import { UNLINK_NONCE_LIFETIME_MS, UNLINK_REQUEST_MAX_BYTES, type Bytes } from '@ptbk/protocol';
import { describe, expect, it } from 'vitest';

import { createMemoryUnlinkNonceStore } from '../../testing/memory-unlink-nonce-store';
import { createTestEngine, engineRecord } from '../../testing/test-engine';
import { createTestRegistration, REGISTRATION_START_MS } from '../../testing/test-registration';
import { createTestUsage } from '../../testing/test-usage';
import { signedUnlink } from '../../testing/test-unlink';
import { orgIdSchema } from '../ids';
import type { Clock } from '../ports/clock';
import { RATE_LIMITS, type RateLimiter } from '../ports/rate-limiter';
import type { EngineStore } from '../registration/engine-store';
import { unlinkEngine } from './unlink-engine';

const ORIGIN = 'https://app.ptbk.test';
const ORG = orgIdSchema.parse('aaaaaaaaaaaaaaaaaaaaaaaaaa');
const NOW = REGISTRATION_START_MS;

/** Counts each rule and key in fixed windows, as the real limiters do; the domain may not import an adapter. */
function countingRateLimiter(clock: Clock): RateLimiter {
    const windows = new Map<string, { readonly start: number; count: number }>();
    return {
        consume(rule, key) {
            const { limit, windowMs } = RATE_LIMITS[rule];
            const id = `${rule}|${key}`;
            const now = clock.nowMs();
            const window = windows.get(id);
            const current = window === undefined || now - window.start >= windowMs ? { start: now, count: 0 } : window;
            current.count += 1;
            windows.set(id, current);
            return Promise.resolve(current.count <= limit ? 'allowed' : 'limited');
        },
    };
}

async function setup(
    wrap: (engines: EngineStore) => Pick<EngineStore, 'remove' | 'findForRegistration'> = (e) => e,
    rateLimiter?: RateLimiter,
) {
    const { stores, clock, logger } = createTestRegistration();
    const engine = await createTestEngine();
    stores.state.engines.set(engine.engineId, engineRecord(engine, ORG));
    const lookups: string[] = [];
    const engines = wrap(stores.engines);
    const told: unknown[] = [];
    const deferred: Promise<unknown>[] = [];
    const deps = {
        engines: {
            remove: engines.remove.bind(engines),
            findForRegistration: (engineId: Parameters<EngineStore['findForRegistration']>[0]) => {
                lookups.push(engineId);
                return engines.findForRegistration(engineId);
            },
        },
        nonces: createMemoryUnlinkNonceStore(),
        notifications: {
            notify: (...args: unknown[]) => {
                told.push(args[2]);
                return Promise.resolve();
            },
        },
        usage: createTestUsage({ logger }).recorder,
        clock,
        random: { bytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)) },
        logger,
        dashboardOrigin: ORIGIN,
        rateLimiter: rateLimiter ?? countingRateLimiter(clock),
    };
    const unlink = (body: Bytes, signatureHeader: string | null, engineId = engine.engineId) =>
        unlinkEngine(deps, { engineId, rawBody: body, signatureHeader, signal: new AbortController().signal }, (task) =>
            deferred.push(task),
        );
    return { stores, clock, logger, engine, lookups, told, unlink, settle: () => Promise.all(deferred) };
}

describe('unlinkEngine', () => {
    it('removes the engine with itself as the actor, logging its ID and the outcome only', async () => {
        const t = await setup();
        const request = await signedUnlink(t.engine, ORIGIN, NOW);
        expect(await t.unlink(request.body, request.signature)).toEqual({ kind: 'removed' });
        await t.settle();
        expect(t.stores.state.engines.get(t.engine.engineId)).toMatchObject({ statusReason: 'removed' });
        expect(t.stores.state.orgAudit).toEqual([expect.objectContaining({ actorKind: 'engine' })]);
        expect(t.told).toEqual([{ kind: 'unlinked' }]);
        expect(t.logger.entries.at(-1)).toEqual({
            level: 'info',
            event: 'engine.unlink',
            fields: { engineId: t.engine.engineId, outcome: 'removed' },
        });
        const logged = JSON.stringify(t.logger.entries);
        expect(logged).not.toContain(request.nonce);
        expect(logged).not.toContain(request.signature);
    });

    it.each([
        ['a missing header', null],
        ['a malformed header', 'ed25519=not-a-signature'],
        ['another scheme', 'rsa=abc'],
    ])('refuses %s before looking the engine up', async (_, header) => {
        const t = await setup();
        const request = await signedUnlink(t.engine, ORIGIN, NOW);
        expect(await t.unlink(request.body, header)).toEqual({ kind: 'bad-signature' });
        expect(t.lookups).toEqual([]);
    });

    it('answers not-found for an engine ID the dashboard never registered', async () => {
        const t = await setup();
        const stranger = await createTestEngine();
        const request = await signedUnlink(stranger, ORIGIN, NOW);
        expect(await t.unlink(request.body, request.signature, stranger.engineId)).toEqual({ kind: 'not-found' });
    });

    it('refuses a signature by another key, under another origin, or over other bytes', async () => {
        const t = await setup();
        const other = await createTestEngine();
        const forged = await signedUnlink(t.engine, ORIGIN, NOW, { signer: other.signer });
        const staging = await signedUnlink(t.engine, 'https://staging.ptbk.test', NOW);
        const genuine = await signedUnlink(t.engine, ORIGIN, NOW);
        const altered = new Uint8Array(genuine.body);
        altered[altered.length - 2] = 0x41;
        for (const [body, signature] of [
            [forged.body, forged.signature],
            [staging.body, staging.signature],
            [altered, genuine.signature],
        ] as const) {
            expect(await t.unlink(body, signature)).toEqual({ kind: 'bad-signature' });
        }
        expect(t.stores.state.engines.get(t.engine.engineId)?.status).toBe('active');
    });

    it('refuses a signed body that is not a strict request, or names another engine', async () => {
        const t = await setup();
        const other = await createTestEngine();
        const oversized = await signedUnlink(t.engine, ORIGIN, NOW, {
            json: { padding: 'x'.repeat(UNLINK_REQUEST_MAX_BYTES) },
        });
        const unknownField = await signedUnlink(t.engine, ORIGIN, NOW, {
            json: { v: 1, engineId: t.engine.engineId, ts: new Date(NOW).toISOString(), nonce: 'x', extra: 1 },
        });
        const mismatch = await signedUnlink(t.engine, ORIGIN, NOW, { engineId: other.engineId });
        for (const request of [oversized, unknownField, mismatch]) {
            expect(await t.unlink(request.body, request.signature)).toEqual({ kind: 'invalid-body' });
        }
        expect(t.stores.state.orgAudit).toEqual([]);
    });

    it('refuses a timestamp more than 120 s off either way, with the server’s time', async () => {
        const t = await setup();
        for (const at of [NOW - 120_001, NOW + 120_001]) {
            const request = await signedUnlink(t.engine, ORIGIN, at);
            expect(await t.unlink(request.body, request.signature)).toEqual({
                kind: 'stale-ts',
                serverTime: new Date(NOW).toISOString(),
            });
        }
        const edge = await signedUnlink(t.engine, ORIGIN, NOW + 120_000);
        expect(await t.unlink(edge.body, edge.signature)).toEqual({ kind: 'removed' });
    });

    it('refuses a replayed nonce within its lifetime and takes it again after', async () => {
        const t = await setup();
        const request = await signedUnlink(t.engine, ORIGIN, NOW);
        expect(await t.unlink(request.body, request.signature)).toEqual({ kind: 'removed' });
        expect(await t.unlink(request.body, request.signature)).toEqual({ kind: 'replayed-nonce' });
        t.clock.advance(UNLINK_NONCE_LIFETIME_MS);
        const again = await signedUnlink(t.engine, ORIGIN, t.clock.nowMs(), { nonce: request.nonce });
        expect(await t.unlink(again.body, again.signature)).toEqual({ kind: 'removed' });
        expect(t.stores.state.orgAudit).toHaveLength(1);
    });

    it('answers removed again for a removed engine and turns a platform suspension into a removal', async () => {
        const t = await setup();
        const record = t.stores.state.engines.get(t.engine.engineId);
        if (record === undefined) throw new Error('no engine');
        t.stores.state.engines.set(t.engine.engineId, {
            ...record,
            status: 'suspended',
            statusReason: 'platform-suspended',
        });
        const first = await signedUnlink(t.engine, ORIGIN, NOW);
        expect(await t.unlink(first.body, first.signature)).toEqual({ kind: 'removed' });
        expect(t.stores.state.engines.get(t.engine.engineId)).toMatchObject({ statusReason: 'removed' });
        const second = await signedUnlink(t.engine, ORIGIN, NOW);
        expect(await t.unlink(second.body, second.signature)).toEqual({ kind: 'removed' });
        await t.settle();
        expect(t.stores.state.orgAudit).toHaveLength(1);
        expect(t.told).toHaveLength(1);
    });

    it('counts the engine’s own limit only for requests its key signed', async () => {
        const t = await setup();
        const { limit } = RATE_LIMITS['unlink-engine'];
        const other = await createTestEngine();
        const genuine = await signedUnlink(t.engine, ORIGIN, NOW);
        const forged = await signedUnlink(t.engine, ORIGIN, NOW, { signer: other.signer });
        for (let attempt = 0; attempt < limit * 3; attempt++) {
            expect(await t.unlink(genuine.body, null)).toEqual({ kind: 'bad-signature' });
            expect(await t.unlink(forged.body, forged.signature)).toEqual({ kind: 'bad-signature' });
        }
        expect(await t.unlink(genuine.body, genuine.signature)).toEqual({ kind: 'removed' });
    });

    it('refuses a signed unlink over the engine’s own limit', async () => {
        const t = await setup();
        const { limit } = RATE_LIMITS['unlink-engine'];
        for (let attempt = 0; attempt < limit; attempt++) {
            const request = await signedUnlink(t.engine, ORIGIN, NOW);
            expect(await t.unlink(request.body, request.signature)).toEqual({ kind: 'removed' });
        }
        const over = await signedUnlink(t.engine, ORIGIN, NOW);
        expect(await t.unlink(over.body, over.signature)).toEqual({ kind: 'rate-limited' });
        t.clock.advance(RATE_LIMITS['unlink-engine'].windowMs);
        const later = await signedUnlink(t.engine, ORIGIN, t.clock.nowMs());
        expect(await t.unlink(later.body, later.signature)).toEqual({ kind: 'removed' });
    });

    it('fails closed and says so when the limiter is unavailable', async () => {
        const t = await setup((engines) => engines, { consume: () => Promise.resolve('unavailable') });
        const request = await signedUnlink(t.engine, ORIGIN, NOW);
        expect(await t.unlink(request.body, request.signature)).toEqual({ kind: 'rate-limited' });
        expect(t.logger.entries).toContainEqual({
            level: 'error',
            event: 'rate-limit.unavailable',
            fields: { rule: 'unlink-engine' },
        });
        expect(t.stores.state.engines.get(t.engine.engineId)?.status).toBe('active');
    });

    it('answers not-found when the engine is gone between the lookup and the removal', async () => {
        const t = await setup((engines) => ({
            findForRegistration: (engineId) => engines.findForRegistration(engineId),
            remove: () => Promise.resolve('not-found'),
        }));
        const request = await signedUnlink(t.engine, ORIGIN, NOW);
        expect(await t.unlink(request.body, request.signature)).toEqual({ kind: 'not-found' });
    });
});
