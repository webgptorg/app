import { env } from 'cloudflare:workers';

import { describeUnlinkNonceStoreContract } from '../../testing/unlink-nonce-store-contract';
import { createDatabase } from './client';
import { createD1UnlinkNonceStore } from './d1-unlink-nonce-store';

describeUnlinkNonceStoreContract('D1', () => ({
    store: createD1UnlinkNonceStore(createDatabase(env.DB)),
    async held(engineId) {
        const row = await env.DB.prepare('SELECT count(*) AS held FROM unlink_nonces WHERE engine_id = ?')
            .bind(engineId)
            .first<{ held: number }>();
        return row?.held ?? 0;
    },
}));
