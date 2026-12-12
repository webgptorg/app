import { lte } from 'drizzle-orm';

import type { UnlinkNonceStore } from '../../domain/engines/unlink-nonce-store';
import type { Database } from './client';
import { unlinkNonces } from './schema';

/** One batch (a transaction): the prune, then an insert that a held nonce turns into nothing. */
export function createD1UnlinkNonceStore(db: Database): UnlinkNonceStore {
    return {
        async claim(engineId, nonce, now, expiresAt) {
            const [, inserted] = await db.batch([
                db.delete(unlinkNonces).where(lte(unlinkNonces.expiresAt, now)),
                db
                    .insert(unlinkNonces)
                    .values({ engineId, nonce, expiresAt })
                    .onConflictDoNothing()
                    .returning({ nonce: unlinkNonces.nonce }),
            ]);
            return inserted.length === 1 ? 'fresh' : 'replayed';
        },
    };
}
