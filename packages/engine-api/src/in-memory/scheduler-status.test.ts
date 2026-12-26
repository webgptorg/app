import { describe, expect, it } from 'vitest';

import { KNOWN_CAPABILITIES } from '../capabilities/capability';
import { createEngineApiClient } from '../client';
import { DEFAULT_CAPABILITIES, actorFromOptions, createInMemoryEngineCore } from '../in-memory-client';
import { OWNER_PERMISSIONS } from '../permissions';
import { withClientReading } from '../reader';

const status = { state: 'waiting-for-goals', nextGoalAt: '2026-12-21T10:00:00Z', nextTaskAt: null } as const;

describe('passive scheduler status', () => {
    it('requires the negotiated capability and tasks.read; repeat reads do not change the result', async () => {
        const core = createInMemoryEngineCore({ seed: { schedulerStatus: status } });
        const owner = createEngineApiClient(
            withClientReading(core.transport(actorFromOptions({ member: { permissions: OWNER_PERMISSIONS } }))),
        );
        const reader = createEngineApiClient(
            withClientReading(
                core.transport(
                    actorFromOptions({
                        member: { permissions: OWNER_PERMISSIONS.filter((permission) => permission !== 'tasks.read') },
                    }),
                ),
            ),
        );
        expect(await owner.schedulerStatus.get(AbortSignal.timeout(5_000))).toEqual({ kind: 'ok', data: status });
        expect(await owner.schedulerStatus.get(AbortSignal.timeout(5_000))).toEqual({ kind: 'ok', data: status });
        expect(await reader.schedulerStatus.get(AbortSignal.timeout(5_000))).toMatchObject({
            kind: 'problem',
            problem: { code: 'forbidden' },
        });
        const older = createInMemoryEngineCore({
            capabilities: DEFAULT_CAPABILITIES.filter(
                (capability) => capability !== KNOWN_CAPABILITIES.schedulerStatus,
            ),
        });
        const legacy = createEngineApiClient(
            withClientReading(older.transport(actorFromOptions({ member: { permissions: OWNER_PERMISSIONS } }))),
        );
        expect(await legacy.schedulerStatus.get(AbortSignal.timeout(5_000))).toMatchObject({ kind: 'problem' });
    });
});
