import { describe, expect, it } from 'vitest';

import type { NotificationEvent } from '../../shared/notifications/registry';
import { createTestEngine, engineRecord } from '../../testing/test-engine';
import { createTestRegistration, REGISTRATION_START_MS } from '../../testing/test-registration';
import { createTestUsage } from '../../testing/test-usage';
import { orgIdSchema, userIdSchema } from '../ids';
import type { NotificationTarget } from '../notifications/notifications';
import { suspensionReason } from '../registration/engine-store';
import { removeEngine } from './remove-engine';

const ORG_A = orgIdSchema.parse('aaaaaaaaaaaaaaaaaaaaaaaaaa');
const ORG_B = orgIdSchema.parse('bbbbbbbbbbbbbbbbbbbbbbbbbb');
const OWNER = userIdSchema.parse('uuuuuuuuuuuuuuuuuuuuuuuuuu');
const NOW = REGISTRATION_START_MS;

async function setup(notify?: () => Promise<void>) {
    const { stores, clock, logger } = createTestRegistration();
    const usage = createTestUsage({ logger });
    const engine = await createTestEngine();
    stores.state.engines.set(engine.engineId, engineRecord(engine, ORG_A));
    const told: { target: NotificationTarget; event: NotificationEvent<'project-removed'> }[] = [];
    const deferred: Promise<unknown>[] = [];
    const deps = {
        engines: stores.engines,
        notifications: {
            notify: (...args: unknown[]) => {
                if (notify !== undefined) {
                    return notify();
                }
                told.push({
                    target: args[1] as NotificationTarget,
                    event: args[2] as NotificationEvent<'project-removed'>,
                });
                return Promise.resolve();
            },
        },
        usage: usage.recorder,
        clock,
        random: { bytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)) },
        logger,
    };
    const defer = (task: Promise<unknown>) => {
        deferred.push(task);
    };
    const settle = () => Promise.all(deferred);
    return { stores, logger, usage, engine, told, deps, defer, settle };
}

describe('removeEngine', () => {
    it('removes the engine for good once, tombstoned and audited, then tells and records it after the response', async () => {
        const t = await setup();
        const remove = (orgId = ORG_A) =>
            removeEngine(
                t.deps,
                { orgId, engineId: t.engine.engineId, actor: { kind: 'user', userId: OWNER } },
                t.defer,
            );

        expect(await remove(ORG_B)).toBe('not-found');
        expect(await remove()).toBe('removed');
        expect(await remove()).toBe('already-removed');
        await t.settle();

        expect(t.stores.state.engines.get(t.engine.engineId)).toMatchObject({
            status: 'suspended',
            statusReason: 'removed',
            updatedAt: NOW,
        });
        expect(t.stores.state.tombstones.has(t.engine.engineId)).toBe(true);
        expect(t.stores.state.orgAudit).toEqual([
            expect.objectContaining({ actorUserId: OWNER, actorKind: 'user', action: 'engine.remove' }),
        ]);
        expect(t.told).toEqual([{ target: { orgId: ORG_A, engineId: t.engine.engineId }, event: { kind: 'removed' } }]);
        expect(t.usage.store.state.events).toEqual([
            expect.objectContaining({
                event: 'engine.removed',
                orgId: ORG_A,
                userId: OWNER,
                engineId: t.engine.engineId,
                props: JSON.stringify({ via: 'removed' }),
            }),
        ]);
        expect(t.logger.entries).toEqual([
            { level: 'info', event: 'engines.removed', fields: { engineId: t.engine.engineId, via: 'removed' } },
        ]);
    });

    it('records the engine itself as the actor of its unlink', async () => {
        const t = await setup();
        expect(
            await removeEngine(
                t.deps,
                { orgId: ORG_A, engineId: t.engine.engineId, actor: { kind: 'engine' } },
                t.defer,
            ),
        ).toBe('removed');
        await t.settle();
        expect(t.stores.state.orgAudit).toEqual([
            expect.objectContaining({ actorUserId: t.engine.engineId, actorKind: 'engine' }),
        ]);
        expect(t.told.map((told) => told.event)).toEqual([{ kind: 'unlinked' }]);
        expect(t.usage.store.state.events).toEqual([
            expect.objectContaining({ userId: null, props: JSON.stringify({ via: 'unlinked' }) }),
        ]);
    });

    it.each([
        ['an error', new TypeError('D1 down'), 'TypeError'],
        ['anything else', 'D1 down', 'unknown'],
    ])('keeps the removal when telling people fails with %s, logging its name only', async (_, thrown, name) => {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a producer may reject with anything
        const t = await setup(() => Promise.reject(thrown));
        expect(
            await removeEngine(
                t.deps,
                { orgId: ORG_A, engineId: t.engine.engineId, actor: { kind: 'user', userId: OWNER } },
                t.defer,
            ),
        ).toBe('removed');
        await t.settle();
        expect(t.logger.entries.at(-1)).toEqual({
            level: 'error',
            event: 'notifications.notify-failed',
            fields: { kind: 'project-removed', error: name },
        });
        expect(t.usage.store.state.events).toHaveLength(1);
    });
});

describe('suspensionReason', () => {
    it('tells a removal from a platform suspension, and an active engine from both', () => {
        expect(suspensionReason({ status: 'active', statusReason: null })).toBeNull();
        expect(suspensionReason({ status: 'suspended', statusReason: 'removed' })).toBe('removed');
        expect(suspensionReason({ status: 'suspended', statusReason: 'platform-suspended' })).toBe('suspended');
        expect(suspensionReason({ status: 'suspended', statusReason: null })).toBe('suspended');
    });
});
