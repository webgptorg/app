import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeBase64Url } from './base64url';
import type { Bytes } from './bytes';
import { concatBytes, utf8Encode } from './bytes';
import { buildHeartbeat, signHeartbeat } from './heartbeat';
import { EngineId, EngineVersion, Timestamp } from './ids';
import vectors from './signed-message-vectors.json';
import { signingInput } from './signing-input';
import { fromHex, toHex } from './testing/hex';
import type { TestIdentity } from './testing/signers';
import { freshIdentity, vectorIdentity } from './testing/signers';
import type { VerifyUnlinkInput } from './unlink';
import {
    TolerantUnlinkResponse,
    UNLINK_ERROR_CODE,
    UNLINK_MAX_SKEW_MS,
    UNLINK_NONCE_BYTES,
    UNLINK_REQUEST_MAX_BYTES,
    UnlinkNonce,
    UnlinkRequest,
    UnlinkResponse,
    buildUnlinkRequest,
    newUnlinkNonce,
    signUnlink,
    unlinkPath,
    verifyUnlink,
} from './unlink';

const TS = '2026-10-16T12:00:00Z';
const ORIGIN = 'https://app.ptbk.io';
const NONCE = 'AAECAwQFBgcICQoLDA0ODw';

async function sha256(bytes: Bytes): Promise<Bytes> {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function headerOver(identity: TestIdentity, message: Bytes): Promise<string> {
    return `ed25519=${encodeBase64Url(await identity.signer.sign(message))}`;
}

function json(identity: TestIdentity, overrides: Record<string, unknown> = {}): Bytes {
    return utf8Encode(JSON.stringify({ v: 1, engineId: identity.engineId, ts: TS, nonce: NONCE, ...overrides }));
}

async function signed(body: (identity: TestIdentity) => Bytes = (identity) => json(identity)) {
    const identity = await freshIdentity();
    const rawBody = body(identity);
    const base: VerifyUnlinkInput = {
        rawBody,
        signatureHeader: await signUnlink(identity.signer, ORIGIN, rawBody),
        engineId: identity.engineId,
        publicKey: identity.publicKey,
        origin: ORIGIN,
        now: Timestamp.parse(TS),
    };
    return {
        identity,
        rawBody,
        verify: (overrides: Partial<VerifyUnlinkInput> = {}) => verifyUnlink({ ...base, ...overrides }),
    };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('unlink golden vector (src/signed-message-vectors.json)', () => {
    it('builds the exact body, digest and signing input', async () => {
        const body = buildUnlinkRequest({
            engineId: EngineId.parse(vectors.key.engineId),
            ts: Timestamp.parse(TS),
            nonce: UnlinkNonce.parse(NONCE),
        });
        expect(new TextDecoder().decode(body)).toBe(vectors.unlink.body);
        expect(toHex(await sha256(body))).toBe(vectors.unlink.bodySha256Hex);
        const input = signingInput('ptbk-unlink-v1', vectors.unlink.origin, fromHex(vectors.unlink.bodySha256Hex));
        expect(toHex(input)).toBe(vectors.unlink.signingInputHex);
    });

    it('signs to the exact header', async () => {
        const { signer } = await vectorIdentity();
        await expect(signUnlink(signer, vectors.unlink.origin, utf8Encode(vectors.unlink.body))).resolves.toBe(
            vectors.unlink.signatureHeader,
        );
    });

    it('verifies the vector', async () => {
        const { publicKey, engineId } = await vectorIdentity();
        const result = await verifyUnlink({
            rawBody: utf8Encode(vectors.unlink.body),
            signatureHeader: vectors.unlink.signatureHeader,
            engineId,
            publicKey,
            origin: vectors.unlink.origin,
            now: Timestamp.parse(TS),
        });
        expect(result.kind).toBe('accepted');
    });
});

describe('UnlinkRequest', () => {
    const valid = { v: 1, engineId: 'aaaqeayeaudaocajbifqydiob4', ts: TS, nonce: NONCE };

    it('accepts a request', () => {
        expect(UnlinkRequest.parse(valid)).toEqual(valid);
    });

    it.each([
        ['an unknown field', { ...valid, reason: 'handed back' }],
        ['v: 2', { ...valid, v: 2 }],
        ['a missing nonce', { ...valid, nonce: undefined }],
        ['a 15-byte nonce', { ...valid, nonce: encodeBase64Url(new Uint8Array(15)) }],
        ['a 17-byte nonce', { ...valid, nonce: encodeBase64Url(new Uint8Array(17)) }],
        ['a padded nonce', { ...valid, nonce: `${NONCE}==` }],
        ['a standard base64 nonce', { ...valid, nonce: 'AAECAwQFBgcICQoLDA0O+w' }],
        ['a nonce with non-zero trailing bits', { ...valid, nonce: 'AAECAwQFBgcICQoLDA0ODx' }],
        ['a non-UTC timestamp', { ...valid, ts: '2026-10-16T14:00:00+02:00' }],
        ['an uppercase engine ID', { ...valid, engineId: valid.engineId.toUpperCase() }],
    ])('rejects %s', (_, value) => {
        expect(UnlinkRequest.safeParse(value).success).toBe(false);
    });
});

describe('UnlinkResponse', () => {
    it('is strict on the dashboard and tolerant on the engine', () => {
        const extended = { v: 1, removed: true, later: 'field' };
        expect(UnlinkResponse.safeParse(extended).success).toBe(false);
        expect(TolerantUnlinkResponse.parse(extended)).toEqual({ v: 1, removed: true });
    });

    it.each([{ v: 1, removed: false }, { v: 2, removed: true }, { v: 1 }])('rejects %j', (value) => {
        expect(TolerantUnlinkResponse.safeParse(value).success).toBe(false);
    });
});

describe('helpers', () => {
    it('builds the path', () => {
        expect(unlinkPath(EngineId.parse('aaaqeayeaudaocajbifqydiob4'))).toBe(
            '/v1/engines/aaaqeayeaudaocajbifqydiob4/unlink',
        );
    });

    it('draws a 16-byte nonce from the random source', () => {
        const bytes = vi.fn((length: number) => new Uint8Array(length).fill(7));
        const nonce = newUnlinkNonce({ bytes });
        expect(bytes).toHaveBeenCalledWith(UNLINK_NONCE_BYTES);
        expect(nonce).toBe(encodeBase64Url(new Uint8Array(16).fill(7)));
    });

    it('builds only the schema fields, in order', async () => {
        const identity = await freshIdentity();
        const input = { engineId: identity.engineId, ts: Timestamp.parse(TS), nonce: UnlinkNonce.parse(NONCE) };
        const body = buildUnlinkRequest({ ...input, extra: 'dropped' } as typeof input);
        expect(new TextDecoder().decode(body)).toBe(
            `{"v":1,"engineId":"${identity.engineId}","ts":"${TS}","nonce":"${NONCE}"}`,
        );
    });

    it('refuses to build a request outside the schema', () => {
        expect(() =>
            buildUnlinkRequest({
                engineId: 'nope' as EngineId,
                ts: Timestamp.parse(TS),
                nonce: UnlinkNonce.parse(NONCE),
            }),
        ).toThrow();
    });

    it.each([
        'https://app.ptbk.io/',
        'https://app.ptbk.io/v1',
        'app.ptbk.io',
        'ftp://app.ptbk.io',
        'HTTPS://APP.PTBK.IO',
    ])('refuses %s as an origin, a configuration bug', async (origin) => {
        const identity = await freshIdentity();
        await expect(signUnlink(identity.signer, origin, json(identity))).rejects.toThrow(RangeError);
    });

    it('accepts an http origin with a port, for local stacks', async () => {
        const { verify, identity, rawBody } = await signed();
        const origin = 'http://localhost:8787';
        const signatureHeader = await signUnlink(identity.signer, origin, rawBody);
        await expect(verify({ origin, signatureHeader })).resolves.toMatchObject({ kind: 'accepted' });
    });

    it('lists the error codes', () => {
        expect(Object.values(UNLINK_ERROR_CODE)).toEqual([
            'bad-signature',
            'invalid-body',
            'stale-timestamp',
            'replayed-nonce',
            'not-found',
        ]);
    });
});

describe('verifyUnlink', () => {
    it('accepts a request signed for this dashboard', async () => {
        const { verify, identity } = await signed();
        await expect(verify()).resolves.toEqual({
            kind: 'accepted',
            request: { v: 1, engineId: identity.engineId, ts: TS, nonce: NONCE },
        });
    });

    describe('bad-signature-header', () => {
        it.each([null, undefined, '', 'ed25519=', 'sig=abc', 'ed25519=***'])('for %j', async (signatureHeader) => {
            const { verify } = await signed();
            await expect(verify({ signatureHeader })).resolves.toEqual({ kind: 'bad-signature-header' });
        });
    });

    describe('bad-signature', () => {
        it('for a forged signature', async () => {
            const { verify } = await signed();
            const signatureHeader = `ed25519=${encodeBase64Url(new Uint8Array(64).fill(9))}`;
            await expect(verify({ signatureHeader })).resolves.toEqual({ kind: 'bad-signature' });
        });

        it('for a request signed with another key than the one registered for the ID', async () => {
            const { verify } = await signed();
            const other = await freshIdentity();
            await expect(verify({ publicKey: other.publicKey })).resolves.toEqual({ kind: 'bad-signature' });
        });

        it("for another engine's valid unlink sent to this engine's path", async () => {
            const { verify, identity } = await signed();
            const thief = await freshIdentity();
            const rawBody = json(thief, { engineId: identity.engineId });
            const signatureHeader = await signUnlink(thief.signer, ORIGIN, rawBody);
            await expect(verify({ rawBody, signatureHeader })).resolves.toEqual({ kind: 'bad-signature' });
        });

        it('for a changed field', async () => {
            const { verify, identity, rawBody } = await signed();
            const changed = json(identity, { ts: '2026-10-16T12:00:01Z' });
            expect(changed.length).toBe(rawBody.length);
            await expect(verify({ rawBody: changed })).resolves.toEqual({ kind: 'bad-signature' });
        });

        it('for a request signed for another dashboard', async () => {
            const { verify, identity, rawBody } = await signed();
            const signatureHeader = await signUnlink(identity.signer, 'https://staging.app.ptbk.io', rawBody);
            await expect(verify({ signatureHeader })).resolves.toEqual({ kind: 'bad-signature' });
        });

        it('for a heartbeat signature over the same bytes', async () => {
            const { verify, identity, rawBody } = await signed();
            const signatureHeader = await signHeartbeat(identity.signer, rawBody);
            await expect(verify({ signatureHeader })).resolves.toEqual({ kind: 'bad-signature' });
        });

        it("for a real heartbeat's body and signature", async () => {
            const { verify, identity } = await signed();
            const rawBody = buildHeartbeat({
                engineId: identity.engineId,
                seq: 1,
                ts: Timestamp.parse(TS),
                version: EngineVersion.parse('1.8.2'),
                uptimeS: 1,
                diskPct: 10,
                ramPct: 10,
                cpuLoad: 'low',
                update: 'none',
                agents: 0,
                members: 0,
            });
            const signatureHeader = await signHeartbeat(identity.signer, rawBody);
            await expect(verify({ rawBody, signatureHeader })).resolves.toEqual({ kind: 'bad-signature' });
        });

        it.each<[string, (body: Bytes, digest: Bytes) => Bytes]>([
            ['the raw body without the context', (body) => body],
            ['the digest without the context', (_, digest) => digest],
            ['the unlink context without the origin', (_, digest) => signingInput('ptbk-unlink-v1', digest)],
            ['the origin with a trailing slash', (_, digest) => signingInput('ptbk-unlink-v1', `${ORIGIN}/`, digest)],
            ['the raw body instead of its digest', (body) => signingInput('ptbk-unlink-v1', ORIGIN, body)],
            ['the heartbeat context', (_, digest) => signingInput('ptbk-heartbeat-v1', ORIGIN, digest)],
            ['the registration context', (_, digest) => signingInput('ptbk-register-v1', ORIGIN, digest)],
            ['the tunnel context', (_, digest) => signingInput('ptbk-tunnel-v1', ORIGIN, digest)],
            ['the hostname context', (_, digest) => signingInput('ptbk-hostname-v1', ORIGIN, digest)],
        ])('for a signature over %s', async (_, messageOf) => {
            const { verify, identity, rawBody } = await signed();
            const signatureHeader = await headerOver(identity, messageOf(rawBody, await sha256(rawBody)));
            await expect(verify({ signatureHeader })).resolves.toEqual({ kind: 'bad-signature' });
        });

        it('never parses the body before the signature verifies', async () => {
            const { verify } = await signed();
            const parse = vi.spyOn(JSON, 'parse');
            const result = await verify({ rawBody: utf8Encode('not json') });
            expect(result).toEqual({ kind: 'bad-signature' });
            expect(parse).not.toHaveBeenCalled();
        });
    });

    describe('invalid-body (signed by the engine, so the signature verifies)', () => {
        it.each<[string, (identity: TestIdentity) => Bytes]>([
            ['an unknown field', (identity) => json(identity, { hostname: 'leak.example' })],
            ['v: 2', (identity) => json(identity, { v: 2 })],
            ['a missing nonce', (identity) => json(identity, { nonce: undefined })],
            ['a short nonce', (identity) => json(identity, { nonce: 'AAECAwQFBgcICQoLDA0O' })],
            ['a non-UTC timestamp', (identity) => json(identity, { ts: '2026-10-16T14:00:00+02:00' })],
            ['a JSON array', () => utf8Encode('[]')],
            ['text that is not JSON', () => utf8Encode('v=1')],
            ['invalid UTF-8', () => Uint8Array.of(0x7b, 0xff, 0x7d)],
            ['a byte order mark', (identity) => concatBytes(Uint8Array.of(0xef, 0xbb, 0xbf), json(identity))],
        ])('for %s', async (_, body) => {
            const { verify } = await signed(body);
            await expect(verify()).resolves.toEqual({ kind: 'invalid-body' });
        });

        it('for a validly signed body of 1 KiB + 1, without hashing it, while exactly 1 KiB is accepted', async () => {
            const padded = (length: number) => (identity: TestIdentity) => {
                const body = json(identity);
                return concatBytes(body, utf8Encode(' '.repeat(length - body.length)));
            };
            const atLimit = await signed(padded(UNLINK_REQUEST_MAX_BYTES));
            expect(atLimit.rawBody.length).toBe(1024);
            await expect(atLimit.verify()).resolves.toMatchObject({ kind: 'accepted' });

            const over = await signed(padded(UNLINK_REQUEST_MAX_BYTES + 1));
            const digest = vi.spyOn(crypto.subtle, 'digest');
            await expect(over.verify()).resolves.toEqual({ kind: 'invalid-body' });
            expect(digest).not.toHaveBeenCalled();
        });
    });

    it('engine-mismatch for a body naming another engine than the path, signed by the path engine', async () => {
        const other = await freshIdentity();
        const { verify } = await signed((identity) => json(identity, { engineId: other.engineId }));
        await expect(verify()).resolves.toEqual({ kind: 'engine-mismatch' });
    });

    describe('stale-ts', () => {
        it.each([
            ['behind', -(UNLINK_MAX_SKEW_MS + 1)],
            ['ahead', UNLINK_MAX_SKEW_MS + 1],
        ])('for a timestamp more than 120 s %s', async (_, offsetMs) => {
            const { verify } = await signed();
            const now = Timestamp.parse(new Date(Date.parse(TS) - offsetMs).toISOString());
            await expect(verify({ now })).resolves.toEqual({ kind: 'stale-ts', serverTime: now });
        });

        it.each([-UNLINK_MAX_SKEW_MS, UNLINK_MAX_SKEW_MS])('accepts exactly %d ms of skew', async (offsetMs) => {
            const { verify } = await signed();
            const now = Timestamp.parse(new Date(Date.parse(TS) - offsetMs).toISOString());
            await expect(verify({ now })).resolves.toMatchObject({ kind: 'accepted' });
        });
    });
});
