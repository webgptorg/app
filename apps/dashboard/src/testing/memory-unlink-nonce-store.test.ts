import { createMemoryUnlinkNonceStore } from './memory-unlink-nonce-store';
import { describeUnlinkNonceStoreContract } from './unlink-nonce-store-contract';

describeUnlinkNonceStoreContract('memory', () => {
    const store = createMemoryUnlinkNonceStore();
    return {
        store,
        held: (engineId) =>
            Promise.resolve([...store.rows.keys()].filter((key) => key.startsWith(`${engineId}|`)).length),
    };
});
