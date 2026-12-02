import { z } from 'zod';

import { encodeBase64Url } from './base64url';
import type { Bytes } from './bytes';
import { utf8Encode } from './bytes';
import type { Signer } from './ed25519';
import { verifyEd25519 } from './ed25519';
import { HEARTBEAT_SIGNATURE_HEADER, parseSignatureHeader } from './heartbeat';
import { EngineId, Timestamp, base64UrlOfLength, ed25519SignatureFromBytes, ed25519SignatureToBytes } from './ids';
import type { Random } from './random';
import { SIGNING_CONTEXT, signingInput } from './signing-input';

/** The same `Ptbk-Signature: ed25519=<sig>` header as a heartbeat's; the signing context tells them apart. */
export const UNLINK_SIGNATURE_HEADER = HEARTBEAT_SIGNATURE_HEADER;
export const UNLINK_REQUEST_MAX_BYTES = 1024;
export const UNLINK_RESPONSE_MAX_BYTES = 1024;
export const UNLINK_MAX_SKEW_MS = 120_000;
export const UNLINK_NONCE_BYTES = 16;
/** How long the dashboard remembers a nonce: longer than the skew window on both sides of `now`. */
export const UNLINK_NONCE_LIFETIME_MS = 5 * 60_000;

/** Canonical base64url of exactly 16 random bytes. */
export const UnlinkNonce = base64UrlOfLength(UNLINK_NONCE_BYTES).brand<'UnlinkNonce'>();
export type UnlinkNonce = z.infer<typeof UnlinkNonce>;

/** An engine removing itself from the dashboard (ADR 0028 c): `ptbk unlink`. */
export const UnlinkRequest = z.strictObject({
    v: z.literal(1),
    engineId: EngineId,
    ts: Timestamp,
    nonce: UnlinkNonce,
});
export type UnlinkRequest = z.infer<typeof UnlinkRequest>;

const responseShape = { v: z.literal(1), removed: z.literal(true) };

/** The dashboard's 200, also for an engine that was already removed or suspended: a removal is idempotent. */
export const UnlinkResponse = z.strictObject(responseShape);
export type UnlinkResponse = z.infer<typeof UnlinkResponse>;
/** What the engine parses the answer with: known fields validated, unknown ones stripped (ADR 0010 §3). */
export const TolerantUnlinkResponse = z.object(responseShape);

/**
 * The problem codes the dashboard answers an unlink with, besides the route helper's `payload-too-large` and
 * `rate-limited`. `not-found` is an engine ID it never registered, or an old dashboard without the route: either way
 * the project has to be removed in the dashboard.
 */
export const UNLINK_ERROR_CODE = Object.freeze({
    badSignature: 'bad-signature',
    invalidBody: 'invalid-body',
    staleTimestamp: 'stale-timestamp',
    replayedNonce: 'replayed-nonce',
    notFound: 'not-found',
} as const);

export function unlinkPath(engineId: EngineId): string {
    return `/v1/engines/${engineId}/unlink`;
}

export function newUnlinkNonce(random: Random): UnlinkNonce {
    return UnlinkNonce.parse(encodeBase64Url(random.bytes(UNLINK_NONCE_BYTES)));
}

/** The exact bytes to send and sign. Throws on input outside the schema, which is a bug, never something to send. */
export function buildUnlinkRequest(input: Omit<UnlinkRequest, 'v'>): Bytes {
    const request: UnlinkRequest = UnlinkRequest.parse({
        v: 1,
        engineId: input.engineId,
        ts: input.ts,
        nonce: input.nonce,
    });
    return utf8Encode(JSON.stringify(request));
}

/**
 * Both sides must sign and verify the same string, so it must be an origin exactly as `URL` serializes it
 * (`https://app.ptbk.io`, no path or trailing slash). Anything else is a configuration bug.
 */
function assertOrigin(origin: string): void {
    let parsed: URL;
    try {
        parsed = new URL(origin);
    } catch {
        throw new RangeError('dashboard origin must be an absolute URL origin');
    }
    if (parsed.origin !== origin || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
        throw new RangeError('dashboard origin must be a serialized http(s) origin');
    }
}

async function unlinkInput(origin: string, body: Bytes): Promise<Bytes> {
    assertOrigin(origin);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    return signingInput(SIGNING_CONTEXT.unlink, origin, digest);
}

/**
 * Returns the `Ptbk-Signature` value, `ed25519=<base64url>`, over `signingInput('ptbk-unlink-v1', origin, sha256(body))`.
 * `origin` is the dashboard's public origin as the engine reaches it, which binds the request to that dashboard.
 */
export async function signUnlink(signer: Signer, origin: string, body: Bytes, signal?: AbortSignal): Promise<string> {
    const signature = await signer.sign(await unlinkInput(origin, body), signal);
    return `ed25519=${ed25519SignatureFromBytes(signature)}`;
}

export interface VerifyUnlinkInput {
    readonly rawBody: Bytes;
    readonly signatureHeader: string | null | undefined;
    /** From the request path, already parsed. */
    readonly engineId: EngineId;
    /** The key registered for the path's engine ID. */
    readonly publicKey: Bytes;
    /** The dashboard's own public origin, from its configuration, never from the request. */
    readonly origin: string;
    /** From the caller's `Clock`. */
    readonly now: Timestamp;
}

export type UnlinkVerification =
    | { readonly kind: 'accepted'; readonly request: UnlinkRequest }
    | { readonly kind: 'bad-signature-header' }
    | { readonly kind: 'bad-signature' }
    | { readonly kind: 'invalid-body' }
    | { readonly kind: 'engine-mismatch' }
    | { readonly kind: 'stale-ts'; readonly serverTime: Timestamp };

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * The dashboard's check on an unlink, in ADR 0028's order: size cap, header, signature over the raw bytes, then (never
 * before) UTF-8, JSON and the strict schema, then path engine ID equals body engine ID and `|now − ts| ≤ 120 s`. The
 * nonce is the caller's to check last, against its store; it is unique only within `UNLINK_NONCE_LIFETIME_MS`.
 */
export async function verifyUnlink(input: VerifyUnlinkInput): Promise<UnlinkVerification> {
    if (input.rawBody.length > UNLINK_REQUEST_MAX_BYTES) return { kind: 'invalid-body' };
    const header = parseSignatureHeader(input.signatureHeader);
    if (header.kind === 'invalid') return { kind: 'bad-signature-header' };
    const signed = await unlinkInput(input.origin, input.rawBody);
    if (!verifyEd25519(input.publicKey, signed, ed25519SignatureToBytes(header.signature))) {
        return { kind: 'bad-signature' };
    }
    const request = parseBody(input.rawBody);
    if (request === undefined) return { kind: 'invalid-body' };
    if (request.engineId !== input.engineId) return { kind: 'engine-mismatch' };
    if (!(Math.abs(Date.parse(input.now) - Date.parse(request.ts)) <= UNLINK_MAX_SKEW_MS)) {
        return { kind: 'stale-ts', serverTime: input.now };
    }
    return { kind: 'accepted', request };
}

function parseBody(rawBody: Bytes): UnlinkRequest | undefined {
    let json: unknown;
    try {
        json = JSON.parse(utf8.decode(rawBody));
    } catch {
        return undefined;
    }
    const parsed = UnlinkRequest.safeParse(json);
    return parsed.success ? parsed.data : undefined;
}
