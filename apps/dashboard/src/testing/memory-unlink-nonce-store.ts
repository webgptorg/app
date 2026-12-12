import type { UnlinkNonceStore } from '../domain/engines/unlink-nonce-store';

export interface MemoryUnlinkNonceStore extends UnlinkNonceStore {
    /** `engineId|nonce` to when it expires, as the D1 table holds them. */
    readonly rows: ReadonlyMap<string, number>;
}

export function createMemoryUnlinkNonceStore(): MemoryUnlinkNonceStore {
    const rows = new Map<string, number>();
    return {
        rows,
        claim(engineId, nonce, now, expiresAt) {
            for (const [key, expiry] of rows) {
                if (expiry <= now) {
                    rows.delete(key);
                }
            }
            const key = `${engineId}|${nonce}`;
            if (rows.has(key)) {
                return Promise.resolve('replayed');
            }
            rows.set(key, expiresAt);
            return Promise.resolve('fresh');
        },
    };
}
