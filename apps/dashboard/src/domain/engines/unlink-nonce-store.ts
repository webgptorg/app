import type { EngineId, UnlinkNonce } from '@ptbk/protocol';

/** Unlink nonces (ADR 0028 c), each kept until it expires: a signed unlink is accepted once within its lifetime. */
export interface UnlinkNonceStore {
    /**
     * Records the engine's nonce until `expiresAt`, atomically, unless it is already held and unexpired at `now`.
     * Expired nonces are pruned on the way, so the store holds only the unlinks of the last few minutes.
     */
    claim(engineId: EngineId, nonce: UnlinkNonce, now: number, expiresAt: number): Promise<'fresh' | 'replayed'>;
}
