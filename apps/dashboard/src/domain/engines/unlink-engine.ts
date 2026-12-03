import {
    ed25519PublicKeyToBytes,
    parseSignatureHeader,
    Timestamp,
    UNLINK_NONCE_LIFETIME_MS,
    verifyUnlink,
    type Bytes,
    type EngineId,
} from '@ptbk/protocol';

import type { RateLimiter } from '../ports/rate-limiter';
import type { EngineStore } from '../registration/engine-store';
import { removeEngine, type RemoveEngineDeps } from './remove-engine';
import type { UnlinkNonceStore } from './unlink-nonce-store';

/** A malformed header was refused before the lookup, so only a signature that does not verify reaches `bad-signature`. */
const REFUSED = {
    'bad-signature-header': 'bad-signature',
    'bad-signature': 'bad-signature',
    'invalid-body': 'invalid-body',
    'engine-mismatch': 'invalid-body',
} as const;

export interface UnlinkEngineDeps extends RemoveEngineDeps {
    readonly engines: Pick<EngineStore, 'remove' | 'findForRegistration'>;
    readonly nonces: UnlinkNonceStore;
    readonly rateLimiter: RateLimiter;
    /** The origin engines sign for, from configuration, never from the request (ADR 0028). */
    readonly dashboardOrigin: string;
}

export interface UnlinkInput {
    /** From the path. */
    readonly engineId: EngineId;
    /** Exactly as received, at most `UNLINK_REQUEST_MAX_BYTES` (the route's cap). */
    readonly rawBody: Bytes;
    readonly signatureHeader: string | null;
    readonly signal: AbortSignal;
}

export type UnlinkOutcome =
    /** Removed now, or already: a removal is idempotent, and a platform suspension became one. */
    | { readonly kind: 'removed' }
    | { readonly kind: 'not-found' }
    /** A missing or malformed header, or a signature the engine's registered key does not verify. */
    | { readonly kind: 'bad-signature' }
    /** Signed, but not a strict `UnlinkRequest`, or for another engine ID than the path's. */
    | { readonly kind: 'invalid-body' }
    | { readonly kind: 'stale-ts'; readonly serverTime: Timestamp }
    | { readonly kind: 'replayed-nonce' }
    /** The engine's own budget, counted only for requests its key signed. */
    | { readonly kind: 'rate-limited' };

/**
 * An engine removing itself (ADR 0028 c, `ptbk unlink`), checked in the ADR's order: header, the key registered for the
 * path's ID (whatever its status), the signature over the raw bytes, then the body, the ID and the time, then the
 * engine's own rate limit, and last the nonce, which is recorded before anything changes. The per-engine budget is
 * counted only once the engine's key verified, so requests nobody signed cannot use it up. Then the same removal as the dashboard's, with the engine as actor.
 * Logs the engine ID and the outcome only: never the nonce, the signature or the body.
 */
export async function unlinkEngine(
    deps: UnlinkEngineDeps,
    input: UnlinkInput,
    defer: (task: Promise<unknown>) => void,
): Promise<UnlinkOutcome> {
    const outcome = await resolve(deps, input, defer);
    deps.logger.info('engine.unlink', { engineId: input.engineId, outcome: outcome.kind });
    return outcome;
}

async function resolve(
    deps: UnlinkEngineDeps,
    input: UnlinkInput,
    defer: (task: Promise<unknown>) => void,
): Promise<UnlinkOutcome> {
    const { engineId } = input;
    if (parseSignatureHeader(input.signatureHeader).kind === 'invalid') {
        return { kind: 'bad-signature' };
    }
    const engine = await deps.engines.findForRegistration(engineId);
    if (engine === null) {
        return { kind: 'not-found' };
    }
    const now = deps.clock.nowMs();
    const verified = await verifyUnlink({
        rawBody: input.rawBody,
        signatureHeader: input.signatureHeader,
        engineId,
        publicKey: ed25519PublicKeyToBytes(engine.publicKey),
        origin: deps.dashboardOrigin,
        now: Timestamp.parse(new Date(now).toISOString()),
    });
    if (verified.kind === 'stale-ts') {
        return { kind: 'stale-ts', serverTime: verified.serverTime };
    }
    if (verified.kind !== 'accepted') {
        return { kind: REFUSED[verified.kind] };
    }
    const budget = await deps.rateLimiter.consume('unlink-engine', engineId, input.signal);
    if (budget === 'unavailable') {
        deps.logger.error('rate-limit.unavailable', { rule: 'unlink-engine' });
    }
    if (budget !== 'allowed') {
        return { kind: 'rate-limited' };
    }
    const nonce = await deps.nonces.claim(engineId, verified.request.nonce, now, now + UNLINK_NONCE_LIFETIME_MS);
    if (nonce === 'replayed') {
        return { kind: 'replayed-nonce' };
    }
    const removed = await removeEngine(deps, { orgId: engine.orgId, engineId, actor: { kind: 'engine' } }, defer);
    return removed === 'not-found' ? { kind: 'not-found' } : { kind: 'removed' };
}
