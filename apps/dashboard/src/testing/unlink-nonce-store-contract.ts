import { createCryptoRandom, newUnlinkNonce, UNLINK_NONCE_LIFETIME_MS, type EngineId } from '@ptbk/protocol';
import { beforeEach, describe, expect, it } from 'vitest';

import type { UnlinkNonceStore } from '../domain/engines/unlink-nonce-store';
import { createTestEngine } from './test-engine';

const PROTOCOL_RANDOM = createCryptoRandom();

const NOW = 1_800_000_000_000;
const EXPIRES = NOW + UNLINK_NONCE_LIFETIME_MS;

export interface UnlinkNonceStoreFixture {
    readonly store: UnlinkNonceStore;
    /** How many nonces the store still holds for the engine, expired or not. */
    held(engineId: EngineId): Promise<number>;
}

/** One suite, run against the D1 and the in-memory nonce store. */
export function describeUnlinkNonceStoreContract(name: string, makeFixture: () => UnlinkNonceStoreFixture): void {
    describe(`UnlinkNonceStore contract: ${name}`, () => {
        let fixture: UnlinkNonceStoreFixture;
        let engineId: EngineId;

        beforeEach(async () => {
            fixture = makeFixture();
            engineId = (await createTestEngine()).engineId;
        });

        it('accepts a nonce once within its lifetime', async () => {
            const nonce = newUnlinkNonce(PROTOCOL_RANDOM);
            expect(await fixture.store.claim(engineId, nonce, NOW, EXPIRES)).toBe('fresh');
            expect(await fixture.store.claim(engineId, nonce, NOW + 1, EXPIRES + 1)).toBe('replayed');
            expect(await fixture.store.claim(engineId, nonce, EXPIRES - 1, EXPIRES * 2)).toBe('replayed');
            expect(await fixture.held(engineId)).toBe(1);
        });

        it('accepts exactly one of two concurrent claims of the same nonce', async () => {
            const nonce = newUnlinkNonce(PROTOCOL_RANDOM);
            const outcomes = await Promise.all([
                fixture.store.claim(engineId, nonce, NOW, EXPIRES),
                fixture.store.claim(engineId, nonce, NOW, EXPIRES),
            ]);
            expect([...outcomes].sort()).toEqual(['fresh', 'replayed']);
            expect(await fixture.held(engineId)).toBe(1);
        });

        it('keeps nonces apart per engine', async () => {
            const nonce = newUnlinkNonce(PROTOCOL_RANDOM);
            const other = (await createTestEngine()).engineId;
            expect(await fixture.store.claim(engineId, nonce, NOW, EXPIRES)).toBe('fresh');
            expect(await fixture.store.claim(other, nonce, NOW, EXPIRES)).toBe('fresh');
        });

        it('accepts a nonce again once it expired, and prunes expired ones', async () => {
            const nonce = newUnlinkNonce(PROTOCOL_RANDOM);
            const stale = newUnlinkNonce(PROTOCOL_RANDOM);
            await fixture.store.claim(engineId, nonce, NOW, EXPIRES);
            await fixture.store.claim(engineId, stale, NOW, EXPIRES);
            expect(await fixture.held(engineId)).toBe(2);
            expect(await fixture.store.claim(engineId, nonce, EXPIRES, EXPIRES * 2)).toBe('fresh');
            expect(await fixture.held(engineId)).toBe(1);
        });
    });
}
