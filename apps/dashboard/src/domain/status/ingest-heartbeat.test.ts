import { HEARTBEAT_MAX_BODY_BYTES, signHeartbeat } from '@ptbk/protocol';
import { describe, expect, it } from 'vitest';

import { testOrgId } from '../../testing/billing-fixtures';
import { createTestEngine } from '../../testing/test-engine';
import { signedHeartbeat } from '../../testing/test-heartbeat';
import { createStatusTestDeps, STATUS_START_MS as START } from '../../testing/test-status';
import type { EngineStatus } from '../registration/engine-store';
import type { RecordHeartbeatInput } from './engine-status-directory';
import { createEngineStatusService } from './engine-status-service';
import { ingestHeartbeat } from './ingest-heartbeat';

async function setup(status: EngineStatus | null, statusReason: string | null = null) {
    const engine = await createTestEngine();
    const orgId = testOrgId();
    const t = createStatusTestDeps();
    const service = createEngineStatusService(t.deps);
    const recorded: RecordHeartbeatInput[] = [];
    const settled: string[] = [];
    const deps = {
        engines: {
            settleLegacyRemoval: (engineId: string) => (settled.push(engineId), Promise.resolve()),
        },
        clock: t.clock,
        logger: t.logger,
        heartbeatEngines: {
            findEngine: () =>
                Promise.resolve(
                    status === null ? null : { orgId, publicKey: engine.publicKey, status, statusReason, label: null },
                ),
        },
        engineStatus: {
            recordHeartbeat: (input: RecordHeartbeatInput) => (recorded.push(input), service.recordHeartbeat(input)),
            getStatus: () => service.getStatus(),
            getActivity: () => service.getActivity(),
            reset: () => service.reset(),
        },
    };
    const { body, signature } = await signedHeartbeat(engine, 1, START);
    const ingest = (signatureHeader: string | null = signature, rawBody = body) =>
        ingestHeartbeat(deps, { engineId: engine.engineId, rawBody, signatureHeader });
    return { ...t, engine, orgId, recorded, settled, ingest };
}

describe('ingestHeartbeat', () => {
    it('hands an active engine’s heartbeat to its object with the row’s organization and key, logging nothing', async () => {
        const t = await setup('active');
        expect((await t.ingest()).kind).toBe('accepted');
        expect(t.recorded).toEqual([
            expect.objectContaining({
                engineId: t.engine.engineId,
                orgId: t.orgId,
                publicKey: t.engine.publicKey,
                receivedAt: START,
            }),
        ]);
        expect(t.logger.entries).toEqual([]);
    });

    it('stops an unknown and a suspended engine before its object is touched, saying why it is suspended', async () => {
        for (const [status, reason, outcome] of [
            [null, null, { kind: 'unknown-engine' }],
            ['suspended', 'removed', { kind: 'engine-suspended', reason: 'removed' }],
            ['suspended', 'platform-suspended', { kind: 'engine-suspended', reason: 'suspended' }],
            ['suspended', null, { kind: 'engine-suspended', reason: 'suspended' }],
            ['suspended', 'owner-revoked', { kind: 'engine-suspended', reason: 'removed' }],
        ] as const) {
            const t = await setup(status, reason);
            expect(await t.ingest()).toEqual(outcome);
            expect(t.recorded).toEqual([]);
            expect(t.logger.entries).toEqual([
                {
                    level: 'warn',
                    event: 'heartbeat.refused',
                    fields: { engineId: t.engine.engineId, outcome: outcome.kind },
                },
            ]);
        }
    });

    it('says why only to a heartbeat the engine signed: a forged or unsigned one gets the plain refusal', async () => {
        for (const statusReason of ['removed', 'platform-suspended']) {
            const t = await setup('suspended', statusReason);
            const other = await createTestEngine();
            const forged = (await signedHeartbeat(other, 1, START)).signature;
            for (const header of [null, 'ed25519=', forged]) {
                expect(await t.ingest(header)).toEqual({ kind: 'engine-suspended', reason: null });
            }
            expect(t.recorded).toEqual([]);
        }
    });

    it('says nothing more to an oversized body, even one the engine signed', async () => {
        const t = await setup('suspended', 'removed');
        const oversized = new Uint8Array(HEARTBEAT_MAX_BODY_BYTES + 1).fill(0x20);
        const signature = await signHeartbeat(t.engine.signer, oversized);
        expect(await t.ingest(signature, oversized)).toEqual({ kind: 'engine-suspended', reason: null });
    });

    it('settles an engine revoked under the old code when it signs a heartbeat, and only then', async () => {
        const t = await setup('suspended', 'owner-revoked');
        expect(await t.ingest(null)).toEqual({ kind: 'engine-suspended', reason: null });
        expect(t.settled).toEqual([]);
        expect(await t.ingest()).toEqual({ kind: 'engine-suspended', reason: 'removed' });
        expect(t.settled).toEqual([t.engine.engineId]);

        const removed = await setup('suspended', 'removed');
        await removed.ingest();
        expect(removed.settled).toEqual([]);
    });

    it('logs the engine ID and the outcome kind of a refused heartbeat, and nothing else', async () => {
        const t = await setup('active');
        expect(await t.ingest(null)).toEqual({ kind: 'bad-signature-header' });
        expect(t.logger.entries).toEqual([
            {
                level: 'warn',
                event: 'heartbeat.refused',
                fields: { engineId: t.engine.engineId, outcome: 'bad-signature-header' },
            },
        ]);
    });
});
