import { EngineVersion, OwnerSetupCommitment } from '@ptbk/protocol';
import { beforeEach, describe, expect, it } from 'vitest';

import { cryptoRandom } from '../adapters/crypto-random';
import { toBase64Url } from '../domain/auth/secrets';
import { newLinkCodeId, newOrgAuditEntryId, newUserId, type OrgId } from '../domain/ids';
import type { AdminAuditEntry } from '../domain/auth/records';
import type { PlatformEngineStore } from '../domain/engines/platform-engine-store';
import { newAdminAuditEntryId } from '../domain/ids';
import type {
    EngineRecord,
    EngineRemoval,
    EngineStore,
    OrgEngineAudit,
    RemovalActor,
} from '../domain/registration/engine-store';
import type { LinkCodeRecord, LinkCodeStore } from '../domain/registration/link-code-store';
import { engineLabelSchema } from '../shared/engine-label';
import type { StoredOrgAuditEntry, StoredTombstone } from './memory-registration-store';
import { createTestEngine, engineRecord, type TestEngine } from './test-engine';

const NOW = 1_800_000_000_000;
const TTL = 30 * 60 * 1000;

export interface RegistrationStoreFixture {
    readonly linkCodes: LinkCodeStore;
    readonly engines: EngineStore;
    readonly platformEngines: PlatformEngineStore;
    addOrg(): Promise<OrgId>;
    /** Sets the engine's row directly, e.g. to a status reason no write produces. */
    suspend(engine: EngineRecord, reason: string): Promise<void>;
    /** The `admin_audit_log` entries about one engine, oldest first. */
    adminAudit(engineId: string): Promise<readonly AdminAuditEntry[]>;
    /** The organization's `org_audit_log` rows, oldest first; the repository itself has no read. */
    orgAudit(orgId: OrgId): Promise<readonly StoredOrgAuditEntry[]>;
    /** The code's stored owner setup commitment, which no store method reads once the code is spent. */
    storedCommitment(codeHash: string): Promise<string | null>;
    /** The engine's `engine_tombstones` row; no store method reads it back. */
    tombstone(engineId: string): Promise<StoredTombstone | null>;
    /** Drops the engine's row (and the organization's foreign key with it), as deleting its organization would. */
    forgetEngine(engineId: string): Promise<void>;
}

function commitment(): OwnerSetupCommitment {
    return OwnerSetupCommitment.parse(toBase64Url(cryptoRandom.bytes(32)));
}

function audit(at: number): OrgEngineAudit {
    return { id: newOrgAuditEntryId(cryptoRandom), actorUserId: newUserId(cryptoRandom), at };
}

function removal(at: number, actor: RemovalActor = { kind: 'user', userId: newUserId(cryptoRandom) }): EngineRemoval {
    return { id: newOrgAuditEntryId(cryptoRandom), actor, at };
}

function adminAudit(action: string, engineId: string, at: number): AdminAuditEntry {
    return {
        id: newAdminAuditEntryId(cryptoRandom),
        adminUserId: newUserId(cryptoRandom),
        action,
        targetType: 'engine',
        targetId: engineId,
        reason: 'Report #1',
        createdAt: at,
    };
}

function codeRecord(orgId: OrgId, overrides: Partial<LinkCodeRecord> = {}): LinkCodeRecord {
    return {
        id: newLinkCodeId(cryptoRandom),
        codeHash: toBase64Url(cryptoRandom.bytes(32)),
        orgId,
        createdByUserId: newUserId(cryptoRandom),
        createdAt: NOW,
        expiresAt: NOW + TTL,
        ownerSetupCommitment: null,
        ...overrides,
    };
}

/** One suite, run against the D1 and the in-memory link-code and engine stores. */
export function describeRegistrationStoreContract(name: string, makeFixture: () => RegistrationStoreFixture): void {
    describe(`LinkCodeStore and EngineStore contract: ${name}`, () => {
        let fixture: RegistrationStoreFixture;
        let orgA: OrgId;
        let orgB: OrgId;
        let engine: TestEngine;

        beforeEach(async () => {
            fixture = makeFixture();
            orgA = await fixture.addOrg();
            orgB = await fixture.addOrg();
            engine = await createTestEngine();
        });

        async function created(
            orgId = orgA,
            at = NOW + 1,
        ): Promise<{ readonly code: LinkCodeRecord; readonly row: EngineRecord }> {
            const code = codeRecord(orgId);
            await fixture.linkCodes.insert(code);
            const row = engineRecord(engine, orgId, { createdAt: at, updatedAt: at });
            expect(await fixture.linkCodes.redeemForNewEngine(code.codeHash, row, null)).toBe('redeemed');
            return { code, row };
        }

        it('reserves a paid launch once and rotates only its issuer’s pending pairing code', async () => {
            const projectName = engineLabelSchema.parse('Cloud test project');
            const code = codeRecord(orgA, { ownerSetupCommitment: commitment(), projectName });
            await fixture.linkCodes.insert(code);
            const claim = {
                orgId: orgA,
                userId: code.createdByUserId,
                id: code.id,
                provider: 'digitalocean' as const,
                now: NOW,
                codeHash: 'a'.repeat(64),
            };
            expect(await fixture.linkCodes.reserveVps({ ...claim, orgId: orgB })).toBe(false);
            expect(await fixture.linkCodes.reserveVps({ ...claim, userId: newUserId(cryptoRandom) })).toBe(false);
            expect(await fixture.linkCodes.reserveVps({ ...claim, now: NOW + TTL })).toBe(false);
            expect(await fixture.storedCommitment(code.codeHash)).toBe(code.ownerSetupCommitment);
            expect(
                (await Promise.all([fixture.linkCodes.reserveVps(claim), fixture.linkCodes.reserveVps(claim)])).sort(),
            ).toEqual([false, true]);
            expect(await fixture.linkCodes.findRedeemable(code.codeHash, NOW)).toBeNull();
            expect(await fixture.linkCodes.findRedeemable(claim.codeHash, NOW)).toEqual({
                orgId: orgA,
                createdByUserId: code.createdByUserId,
                ownerSetupCommitment: null,
                projectName,
            });
            expect(await fixture.linkCodes.vpsStatus(orgB, code.id)).toBeNull();
            await fixture.linkCodes.finishVps(claim, null);
            const retry = { ...claim, codeHash: 'b'.repeat(64), now: NOW + 1 };
            expect(await fixture.linkCodes.reserveVps(retry)).toBe(true);
            await fixture.linkCodes.finishVps(retry, '123');
            await fixture.linkCodes.finishVps(claim, null);
            expect(await fixture.linkCodes.vpsStatus(orgA, code.id)).toEqual({
                provider: 'digitalocean',
                resourceId: '123',
                startedAt: NOW + 1,
            });
        });

        it('finds a code by hash until it expires', async () => {
            const code = codeRecord(orgA);
            await fixture.linkCodes.insert(code);
            expect((await fixture.linkCodes.findRedeemable(code.codeHash, NOW))?.orgId).toBe(orgA);
            expect((await fixture.linkCodes.findRedeemable(code.codeHash, NOW + TTL - 1))?.orgId).toBe(orgA);
            expect(await fixture.linkCodes.findRedeemable(code.codeHash, NOW + TTL)).toBeNull();
            expect(await fixture.linkCodes.findRedeemable(codeRecord(orgA).codeHash, NOW)).toBeNull();
        });

        it('hands out a code’s owner setup commitment while it is redeemable, and none once it has expired', async () => {
            const withCommitment = codeRecord(orgA, { ownerSetupCommitment: commitment() });
            const without = codeRecord(orgA);
            await fixture.linkCodes.insert(withCommitment);
            await fixture.linkCodes.insert(without);
            expect(await fixture.linkCodes.findRedeemable(withCommitment.codeHash, NOW + TTL - 1)).toEqual({
                orgId: orgA,
                createdByUserId: withCommitment.createdByUserId,
                ownerSetupCommitment: withCommitment.ownerSetupCommitment,
            });
            expect(await fixture.linkCodes.findRedeemable(without.codeHash, NOW)).toEqual({
                orgId: orgA,
                createdByUserId: without.createdByUserId,
                ownerSetupCommitment: null,
            });
            expect(await fixture.linkCodes.findRedeemable(withCommitment.codeHash, NOW + TTL)).toBeNull();
        });

        it('nulls the commitment in the write that redeems a code, for a new and for a known engine', async () => {
            const first = codeRecord(orgA, { ownerSetupCommitment: commitment() });
            await fixture.linkCodes.insert(first);
            const row = engineRecord(engine, orgA, { createdAt: NOW + 1, updatedAt: NOW + 1 });
            expect(await fixture.linkCodes.redeemForNewEngine(first.codeHash, row, null)).toBe('redeemed');
            expect(await fixture.storedCommitment(first.codeHash)).toBeNull();

            const second = codeRecord(orgA, { ownerSetupCommitment: commitment() });
            await fixture.linkCodes.insert(second);
            const refresh = {
                engineId: engine.engineId,
                orgId: orgA,
                mode: 'tunnel',
                engineVersion: EngineVersion.parse('2.0.0'),
                now: NOW + 2,
            } as const;
            expect(await fixture.linkCodes.redeemForExistingEngine(second.codeHash, refresh)).toBe('redeemed');
            expect(await fixture.storedCommitment(second.codeHash)).toBeNull();
        });

        it('keeps the commitment of a code whose redemption lost, and nulls it when the code is cancelled', async () => {
            const code = codeRecord(orgA, { ownerSetupCommitment: commitment() });
            await fixture.linkCodes.insert(code);
            const foreign = engineRecord(engine, orgB, { createdAt: NOW + 1 });
            expect(await fixture.linkCodes.redeemForNewEngine(code.codeHash, foreign, null)).toBe('conflict');
            expect(await fixture.storedCommitment(code.codeHash)).toBe(code.ownerSetupCommitment);
            expect(await fixture.linkCodes.cancel(orgA, code.id, NOW + 1)).toBe('cancelled');
            expect(await fixture.storedCommitment(code.codeHash)).toBeNull();
        });

        it('clears the commitment of every expired code, and of no code still redeemable', async () => {
            const expiring = codeRecord(orgA, { ownerSetupCommitment: commitment() });
            const later = codeRecord(orgB, { ownerSetupCommitment: commitment(), expiresAt: NOW + TTL * 2 });
            await fixture.linkCodes.insert(expiring);
            await fixture.linkCodes.insert(later);
            await fixture.linkCodes.clearExpiredCommitments(NOW + TTL - 1);
            expect(await fixture.storedCommitment(expiring.codeHash)).toBe(expiring.ownerSetupCommitment);
            // Codes other tests left behind may expire at the same time in a shared database.
            expect(await fixture.linkCodes.clearExpiredCommitments(NOW + TTL)).toBeGreaterThanOrEqual(1);
            expect(await fixture.storedCommitment(expiring.codeHash)).toBeNull();
            expect(await fixture.storedCommitment(later.codeHash)).toBe(later.ownerSetupCommitment);
            expect(await fixture.linkCodes.clearExpiredCommitments(NOW + TTL)).toBe(0);
        });

        it('refuses a second code with the same hash', async () => {
            const code = codeRecord(orgA);
            await fixture.linkCodes.insert(code);
            await expect(fixture.linkCodes.insert(codeRecord(orgB, { codeHash: code.codeHash }))).rejects.toThrow();
        });

        it('refuses a second code with the same ID', async () => {
            const code = codeRecord(orgA);
            await fixture.linkCodes.insert(code);
            await expect(fixture.linkCodes.insert(codeRecord(orgA, { id: code.id }))).rejects.toThrow();
        });

        it('tells the organization whether its code is pending, expired or linked, and nobody else', async () => {
            const code = codeRecord(orgA);
            await fixture.linkCodes.insert(code);
            expect(await fixture.linkCodes.findState(orgA, code.id, NOW)).toEqual({
                kind: 'pending',
                expiresAt: NOW + TTL,
            });
            expect(await fixture.linkCodes.findState(orgA, code.id, NOW + TTL)).toEqual({ kind: 'expired' });
            expect(await fixture.linkCodes.findState(orgB, code.id, NOW)).toBeNull();
            expect(await fixture.linkCodes.findState(orgA, newLinkCodeId(cryptoRandom), NOW)).toBeNull();
        });

        it('keeps a redeemed code linked after it would have expired', async () => {
            const { code } = await created();
            const linked = { kind: 'linked', engineId: engine.engineId };
            expect(await fixture.linkCodes.findState(orgA, code.id, NOW + 2)).toEqual(linked);
            expect(await fixture.linkCodes.findState(orgA, code.id, NOW + TTL * 10)).toEqual(linked);
            expect(await fixture.linkCodes.findState(orgB, code.id, NOW + 2)).toBeNull();
        });

        it('allows only one concurrent insert into the last hourly slot, independently for each organization', async () => {
            const cancelled = () => codeRecord(orgA, { expiresAt: NOW });
            await Promise.all(Array.from({ length: 199 }, () => fixture.linkCodes.insert(cancelled())));
            const issue = () => fixture.linkCodes.insert(codeRecord(orgA));
            expect((await Promise.all([issue(), issue()])).sort()).toEqual(['inserted', 'rate-limited']);
            expect(await fixture.linkCodes.insert(codeRecord(orgB))).toBe('inserted');
            const nextHour = NOW + 60 * 60 * 1000;
            expect(
                await fixture.linkCodes.insert(codeRecord(orgA, { createdAt: nextHour, expiresAt: nextHour + TTL })),
            ).toBe('inserted');
        });

        it('lists the organization’s redeemable codes, newest first, and only those', async () => {
            const older = codeRecord(orgA);
            const newer = codeRecord(orgA, { createdAt: NOW + 5, expiresAt: NOW + 5 + TTL });
            await fixture.linkCodes.insert(older);
            await fixture.linkCodes.insert(newer);
            await fixture.linkCodes.insert(codeRecord(orgA, { createdAt: NOW - TTL, expiresAt: NOW }));
            await fixture.linkCodes.insert(codeRecord(orgB));
            await created(orgA);
            expect(await fixture.linkCodes.listPending(orgA, NOW + 5)).toEqual([
                { id: newer.id, createdAt: newer.createdAt, expiresAt: newer.expiresAt },
                { id: older.id, createdAt: older.createdAt, expiresAt: older.expiresAt },
            ]);
            expect(await fixture.linkCodes.listPending(orgA, NOW + TTL)).toEqual([
                { id: newer.id, createdAt: newer.createdAt, expiresAt: newer.expiresAt },
            ]);
        });

        it('cancels a pending code of the organization so nothing can redeem it, and nothing else', async () => {
            const code = codeRecord(orgA);
            await fixture.linkCodes.insert(code);
            expect(await fixture.linkCodes.cancel(orgB, code.id, NOW + 1)).toBe('not-found');
            expect(await fixture.linkCodes.cancel(orgA, newLinkCodeId(cryptoRandom), NOW + 1)).toBe('not-found');
            expect(await fixture.linkCodes.cancel(orgA, code.id, NOW + 1)).toBe('cancelled');
            expect(await fixture.linkCodes.cancel(orgA, code.id, NOW + 2)).toBe('not-found');
            expect(await fixture.linkCodes.findState(orgA, code.id, NOW + 1)).toEqual({ kind: 'expired' });
            expect(await fixture.linkCodes.findRedeemable(code.codeHash, NOW + 1)).toBeNull();
            expect(await fixture.linkCodes.listPending(orgA, NOW + 1)).toEqual([]);
            expect(
                await fixture.linkCodes.redeemForNewEngine(
                    code.codeHash,
                    engineRecord(engine, orgA, { createdAt: NOW + 1 }),
                    null,
                ),
            ).toBe('conflict');

            const { code: used } = await created(orgA, NOW + 2);
            expect(await fixture.linkCodes.cancel(orgA, used.id, NOW + 3)).toBe('not-found');
            expect(await fixture.linkCodes.findState(orgA, used.id, NOW + 3)).toEqual({
                kind: 'linked',
                engineId: engine.engineId,
            });
            const expired = codeRecord(orgA, { expiresAt: NOW });
            await fixture.linkCodes.insert(expired);
            expect(await fixture.linkCodes.cancel(orgA, expired.id, NOW)).toBe('not-found');
        });

        it('redeems a code once, inserting the engine in the code organization', async () => {
            const { code, row } = await created();
            expect(await fixture.engines.findForRegistration(engine.engineId)).toEqual(row);
            expect(await fixture.linkCodes.findRedeemable(code.codeHash, NOW + 2)).toBeNull();
            const other = await createTestEngine();
            expect(
                await fixture.linkCodes.redeemForNewEngine(
                    code.codeHash,
                    engineRecord(other, orgA, { createdAt: NOW + 2 }),
                    null,
                ),
            ).toBe('conflict');
            expect(await fixture.engines.findForRegistration(other.engineId)).toBeNull();
        });

        it('changes nothing when the code is expired, belongs to another organization or the engine exists', async () => {
            const expired = codeRecord(orgA, { expiresAt: NOW });
            await fixture.linkCodes.insert(expired);
            expect(
                await fixture.linkCodes.redeemForNewEngine(
                    expired.codeHash,
                    engineRecord(engine, orgA, { createdAt: NOW }),
                    null,
                ),
            ).toBe('conflict');
            const foreign = codeRecord(orgB);
            await fixture.linkCodes.insert(foreign);
            expect(
                await fixture.linkCodes.redeemForNewEngine(
                    foreign.codeHash,
                    engineRecord(engine, orgA, { createdAt: NOW }),
                    null,
                ),
            ).toBe('conflict');
            expect(await fixture.engines.findForRegistration(engine.engineId)).toBeNull();
            await created(orgA);
            const again = codeRecord(orgA);
            await fixture.linkCodes.insert(again);
            expect(
                await fixture.linkCodes.redeemForNewEngine(
                    again.codeHash,
                    engineRecord(engine, orgA, { createdAt: NOW + 5 }),
                    null,
                ),
            ).toBe('conflict');
            expect((await fixture.linkCodes.findRedeemable(again.codeHash, NOW + 5))?.orgId).toBe(orgA);
            expect((await fixture.linkCodes.findRedeemable(foreign.codeHash, NOW + 5))?.orgId).toBe(orgB);
        });

        it('refreshes an active engine of the code organization with a new code', async () => {
            const { row } = await created();
            const code = codeRecord(orgA);
            await fixture.linkCodes.insert(code);
            const refresh = {
                engineId: engine.engineId,
                orgId: orgA,
                mode: 'direct',
                engineVersion: EngineVersion.parse('2.0.0'),
                now: NOW + 10,
            } as const;
            expect(await fixture.linkCodes.redeemForExistingEngine(code.codeHash, refresh)).toBe('redeemed');
            expect(await fixture.engines.findForRegistration(engine.engineId)).toEqual({
                ...row,
                mode: 'direct',
                engineVersion: '2.0.0',
                updatedAt: NOW + 10,
            });
            expect(await fixture.linkCodes.findRedeemable(code.codeHash, NOW + 10)).toBeNull();
            expect(await fixture.linkCodes.redeemForExistingEngine(code.codeHash, { ...refresh, now: NOW + 11 })).toBe(
                'conflict',
            );
        });

        it('refreshes neither a suspended engine nor one of another organization, and keeps the code', async () => {
            const { row } = await created();
            const foreign = codeRecord(orgB);
            await fixture.linkCodes.insert(foreign);
            const refresh = {
                engineId: engine.engineId,
                mode: 'direct',
                engineVersion: EngineVersion.parse('2.0.0'),
                now: NOW + 10,
            } as const;
            expect(await fixture.linkCodes.redeemForExistingEngine(foreign.codeHash, { ...refresh, orgId: orgB })).toBe(
                'conflict',
            );
            await fixture.suspend(row, 'removed');
            const code = codeRecord(orgA);
            await fixture.linkCodes.insert(code);
            expect(await fixture.linkCodes.redeemForExistingEngine(code.codeHash, { ...refresh, orgId: orgA })).toBe(
                'conflict',
            );
            expect((await fixture.linkCodes.findRedeemable(code.codeHash, NOW + 10))?.orgId).toBe(orgA);
            expect((await fixture.linkCodes.findRedeemable(foreign.codeHash, NOW + 10))?.orgId).toBe(orgB);
            expect(await fixture.engines.findForRegistration(engine.engineId)).toEqual({
                ...row,
                status: 'suspended',
                statusReason: 'removed',
            });
        });

        it('counts only the organization’s own active engines', async () => {
            const { row } = await created(orgA);
            expect(await fixture.engines.countActive(orgA)).toBe(1);
            expect(await fixture.engines.countActive(orgB)).toBe(0);
            await fixture.suspend(row, 'removed');
            expect(await fixture.engines.countActive(orgA)).toBe(0);
        });

        it('lists and finds only the organization’s own engines, oldest first', async () => {
            const { row: first } = await created(orgA, NOW + 1);
            engine = await createTestEngine();
            const { row: second } = await created(orgA, NOW + 2);
            engine = await createTestEngine();
            const { row: foreign } = await created(orgB);
            expect(await fixture.engines.listForOrg(orgA)).toEqual([first, second]);
            expect(await fixture.engines.listForOrg(orgB)).toEqual([foreign]);
            expect(await fixture.engines.findInOrg(orgA, first.engineId)).toEqual(first);
            expect(await fixture.engines.findInOrg(orgA, foreign.engineId)).toBeNull();
            expect(await fixture.engines.findInOrg(orgB, first.engineId)).toBeNull();
            expect(await fixture.engines.findInOrg(orgA, (await createTestEngine()).engineId)).toBeNull();
        });

        it('removes an engine of the organization once, with its tombstone and one audit entry', async () => {
            const { row } = await created(orgA);
            const entry = removal(NOW + 20);
            expect(await fixture.engines.isTombstoned(engine.engineId)).toBe(false);
            expect(await fixture.engines.remove(orgA, engine.engineId, entry)).toBe('removed');
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toEqual({
                ...row,
                status: 'suspended',
                statusReason: 'removed',
                updatedAt: NOW + 20,
            });
            expect(await fixture.orgAudit(orgA)).toEqual([
                {
                    id: entry.id,
                    orgId: orgA,
                    actorUserId: entry.actor.kind === 'user' ? entry.actor.userId : '',
                    action: 'engine.remove',
                    targetType: 'engine',
                    targetId: engine.engineId,
                    createdAt: NOW + 20,
                    actorKind: 'user',
                },
            ]);
            expect(await fixture.tombstone(engine.engineId)).toEqual({
                publicKey: row.publicKey,
                hostname: row.hostname,
                removedAt: NOW + 20,
            });
            expect(await fixture.engines.isTombstoned(engine.engineId)).toBe(true);
            expect(await fixture.engines.remove(orgA, engine.engineId, removal(NOW + 30))).toBe('already-removed');
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toMatchObject({ updatedAt: NOW + 20 });
            expect(await fixture.orgAudit(orgA)).toHaveLength(1);
            expect(await fixture.tombstone(engine.engineId)).toMatchObject({ removedAt: NOW + 20 });
        });

        it('logs the engine itself as the actor of its unlink', async () => {
            await created(orgA);
            const entry = removal(NOW + 20, { kind: 'engine' });
            expect(await fixture.engines.remove(orgA, engine.engineId, entry)).toBe('removed');
            expect(await fixture.orgAudit(orgA)).toEqual([
                {
                    id: entry.id,
                    orgId: orgA,
                    actorUserId: engine.engineId,
                    action: 'engine.remove',
                    targetType: 'engine',
                    targetId: engine.engineId,
                    createdAt: NOW + 20,
                    actorKind: 'engine',
                },
            ]);
        });

        it('turns a platform suspension into a removal', async () => {
            const { row } = await created(orgA);
            await fixture.suspend(row, 'platform-suspended');
            expect(await fixture.engines.remove(orgA, engine.engineId, removal(NOW + 20))).toBe('removed');
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toMatchObject({
                status: 'suspended',
                statusReason: 'removed',
            });
            expect(await fixture.orgAudit(orgA)).toHaveLength(1);
            expect(await fixture.engines.isTombstoned(engine.engineId)).toBe(true);
        });

        it('keeps a tombstone made before, e.g. by the migration, and writes no second one', async () => {
            const { row } = await created(orgA);
            await fixture.suspend(row, 'platform-suspended');
            expect(await fixture.engines.remove(orgA, engine.engineId, removal(NOW + 20))).toBe('removed');
            await fixture.suspend(row, 'platform-suspended');
            expect(await fixture.engines.remove(orgA, engine.engineId, removal(NOW + 30))).toBe('removed');
            expect(await fixture.tombstone(engine.engineId)).toMatchObject({ removedAt: NOW + 20 });
        });

        it('cannot remove another organization’s engine or one that does not exist', async () => {
            const { row } = await created(orgA);
            expect(await fixture.engines.remove(orgB, engine.engineId, removal(NOW + 20))).toBe('not-found');
            expect(await fixture.engines.remove(orgA, (await createTestEngine()).engineId, removal(NOW + 20))).toBe(
                'not-found',
            );
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toEqual(row);
            expect(await fixture.orgAudit(orgA)).toEqual([]);
            expect(await fixture.orgAudit(orgB)).toEqual([]);
            expect(await fixture.engines.isTombstoned(engine.engineId)).toBe(false);
        });

        it('keeps the tombstone after the engine’s row is gone', async () => {
            const { row } = await created(orgA);
            await fixture.engines.remove(orgA, engine.engineId, removal(NOW + 20));
            await fixture.forgetEngine(engine.engineId);
            expect(await fixture.engines.findForRegistration(engine.engineId)).toBeNull();
            expect(await fixture.engines.isTombstoned(engine.engineId)).toBe(true);
            expect(await fixture.tombstone(engine.engineId)).toEqual({
                publicKey: row.publicKey,
                hostname: row.hostname,
                removedAt: NOW + 20,
            });
        });

        it('reads a revocation the old code wrote as removed, and settles it once seen, without a second entry', async () => {
            const { row } = await created(orgA);
            await fixture.suspend(row, 'owner-revoked');
            expect(await fixture.engines.remove(orgA, engine.engineId, removal(NOW + 20))).toBe('already-removed');
            expect(await fixture.orgAudit(orgA)).toEqual([]);
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toEqual({
                ...row,
                status: 'suspended',
                statusReason: 'removed',
            });
            expect(await fixture.tombstone(engine.engineId)).toEqual({
                publicKey: row.publicKey,
                hostname: row.hostname,
                removedAt: row.updatedAt,
            });
        });

        it('settles a legacy revocation by ID, idempotently, and leaves every other engine alone', async () => {
            const { row } = await created(orgA);
            await fixture.suspend(row, 'owner-revoked');
            const unknown = (await createTestEngine()).engineId;
            await fixture.engines.settleLegacyRemoval(unknown);
            await fixture.engines.settleLegacyRemoval(engine.engineId);
            await fixture.engines.settleLegacyRemoval(engine.engineId);
            expect(await fixture.engines.findForRegistration(engine.engineId)).toMatchObject({
                statusReason: 'removed',
                updatedAt: row.updatedAt,
            });
            expect(await fixture.engines.isTombstoned(engine.engineId)).toBe(true);
            expect(await fixture.engines.isTombstoned(unknown)).toBe(false);
            expect(await fixture.orgAudit(orgA)).toEqual([]);
        });

        it('does not settle a platform suspension or an active engine', async () => {
            const { row } = await created(orgA);
            await fixture.engines.settleLegacyRemoval(engine.engineId);
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toEqual(row);
            await fixture.suspend(row, 'platform-suspended');
            await fixture.engines.settleLegacyRemoval(engine.engineId);
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toMatchObject({
                statusReason: 'platform-suspended',
            });
            expect(await fixture.engines.isTombstoned(engine.engineId)).toBe(false);
        });

        it('sets, keeps and clears the owner’s label, with one audit entry per change and never the label', async () => {
            const { row } = await created(orgA);
            const label = engineLabelSchema.parse('Produkce – Brno (2)');
            const entry = audit(NOW + 20);
            expect(await fixture.engines.rename(orgA, engine.engineId, label, entry)).toBe('renamed');
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toEqual({
                ...row,
                label,
                updatedAt: NOW + 20,
            });
            expect(await fixture.orgAudit(orgA)).toEqual([
                {
                    id: entry.id,
                    orgId: orgA,
                    actorUserId: entry.actorUserId,
                    action: 'engine.rename',
                    targetType: 'engine',
                    targetId: engine.engineId,
                    createdAt: NOW + 20,
                    actorKind: 'user',
                },
            ]);
            expect(await fixture.engines.rename(orgA, engine.engineId, label, audit(NOW + 30))).toBe('unchanged');
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toMatchObject({ updatedAt: NOW + 20 });
            expect(await fixture.orgAudit(orgA)).toHaveLength(1);
            expect(await fixture.engines.rename(orgA, engine.engineId, null, audit(NOW + 40))).toBe('renamed');
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toMatchObject({ label: null });
            expect(await fixture.engines.rename(orgA, engine.engineId, null, audit(NOW + 50))).toBe('unchanged');
            expect((await fixture.orgAudit(orgA)).map((logged) => logged.action)).toEqual([
                'engine.rename',
                'engine.rename',
            ]);
        });

        it('keeps the label when the engine re-registers or is removed', async () => {
            await created(orgA);
            const label = engineLabelSchema.parse('Staging');
            await fixture.engines.rename(orgA, engine.engineId, label, audit(NOW + 5));
            const code = codeRecord(orgA);
            await fixture.linkCodes.insert(code);
            const refresh = {
                engineId: engine.engineId,
                orgId: orgA,
                mode: 'tunnel',
                engineVersion: EngineVersion.parse('2.0.0'),
                now: NOW + 10,
            } as const;
            expect(await fixture.linkCodes.redeemForExistingEngine(code.codeHash, refresh)).toBe('redeemed');
            expect(await fixture.engines.remove(orgA, engine.engineId, removal(NOW + 20))).toBe('removed');
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toMatchObject({
                label,
                status: 'suspended',
            });
        });

        it('cannot rename another organization’s engine or one that does not exist', async () => {
            const { row } = await created(orgA);
            const label = engineLabelSchema.parse('Mine now');
            expect(await fixture.engines.rename(orgB, engine.engineId, label, audit(NOW + 20))).toBe('not-found');
            expect(await fixture.engines.rename(orgA, (await createTestEngine()).engineId, label, audit(NOW))).toBe(
                'not-found',
            );
            expect(await fixture.engines.findInOrg(orgA, engine.engineId)).toEqual(row);
            expect(await fixture.orgAudit(orgA)).toEqual([]);
            expect(await fixture.orgAudit(orgB)).toEqual([]);
        });

        it('logs a concurrent double removal once', async () => {
            await created(orgA);
            const outcomes = await Promise.all([
                fixture.engines.remove(orgA, engine.engineId, removal(NOW + 20)),
                fixture.engines.remove(orgA, engine.engineId, removal(NOW + 20)),
            ]);
            expect([...outcomes].sort()).toEqual(['already-removed', 'removed']);
            expect(await fixture.orgAudit(orgA)).toHaveLength(1);
        });

        describe('platform suspension (I-05)', () => {
            it('suspends an active engine of any organization once, with one audit entry', async () => {
                const { row } = await created(orgB);
                const entry = adminAudit('admin.engine.suspend', engine.engineId, NOW + 20);
                expect(await fixture.platformEngines.find(engine.engineId)).toEqual(row);
                expect(await fixture.platformEngines.suspend(engine.engineId, entry)).toBe('suspended');
                const suspended = {
                    ...row,
                    status: 'suspended',
                    statusReason: 'platform-suspended',
                    updatedAt: NOW + 20,
                };
                expect(await fixture.platformEngines.find(engine.engineId)).toEqual(suspended);
                expect(await fixture.adminAudit(engine.engineId)).toEqual([entry]);
                expect(
                    await fixture.platformEngines.suspend(
                        engine.engineId,
                        adminAudit('admin.engine.suspend', engine.engineId, NOW + 30),
                    ),
                ).toBe('already-suspended');
                expect(await fixture.platformEngines.find(engine.engineId)).toEqual(suspended);
                expect(await fixture.adminAudit(engine.engineId)).toEqual([entry]);
                expect(await fixture.engines.countActive(orgB)).toBe(0);
            });

            it('lifts a platform suspension with its own audit entry, and nothing else', async () => {
                const { row } = await created(orgA);
                expect(
                    await fixture.platformEngines.unsuspend(
                        engine.engineId,
                        adminAudit('admin.engine.unsuspend', engine.engineId, NOW + 10),
                    ),
                ).toBe('not-suspended');
                await fixture.platformEngines.suspend(
                    engine.engineId,
                    adminAudit('admin.engine.suspend', engine.engineId, NOW + 20),
                );
                const lift = adminAudit('admin.engine.unsuspend', engine.engineId, NOW + 30);
                expect(await fixture.platformEngines.unsuspend(engine.engineId, lift)).toBe('unsuspended');
                expect(await fixture.platformEngines.find(engine.engineId)).toEqual({ ...row, updatedAt: NOW + 30 });
                expect((await fixture.adminAudit(engine.engineId)).map((entry) => entry.action)).toEqual([
                    'admin.engine.suspend',
                    'admin.engine.unsuspend',
                ]);
                await fixture.suspend(row, 'unpaid');
                expect(
                    await fixture.platformEngines.unsuspend(
                        engine.engineId,
                        adminAudit('admin.engine.unsuspend', engine.engineId, NOW + 40),
                    ),
                ).toBe('not-suspended');
                expect(await fixture.adminAudit(engine.engineId)).toHaveLength(2);
            });

            it('never lifts a removal', async () => {
                const { row } = await created(orgA);
                expect(await fixture.engines.remove(orgA, engine.engineId, removal(NOW + 10))).toBe('removed');
                const revoked = await fixture.platformEngines.find(engine.engineId);
                expect(revoked).toMatchObject({ status: 'suspended', statusReason: 'removed' });
                for (const at of [NOW + 20, NOW + 30]) {
                    expect(
                        await fixture.platformEngines.unsuspend(
                            engine.engineId,
                            adminAudit('admin.engine.unsuspend', engine.engineId, at),
                        ),
                    ).toBe('removed');
                }
                expect(
                    await fixture.platformEngines.suspend(
                        engine.engineId,
                        adminAudit('admin.engine.suspend', engine.engineId, NOW + 40),
                    ),
                ).toBe('already-suspended');
                expect(await fixture.platformEngines.find(engine.engineId)).toEqual(revoked);
                expect(await fixture.adminAudit(engine.engineId)).toEqual([]);
                expect(row.status).toBe('active');
            });

            it('never lifts a revocation the old code wrote', async () => {
                const { row } = await created(orgA);
                await fixture.suspend(row, 'owner-revoked');
                expect(
                    await fixture.platformEngines.unsuspend(
                        engine.engineId,
                        adminAudit('admin.engine.unsuspend', engine.engineId, NOW + 20),
                    ),
                ).toBe('removed');
                expect(await fixture.adminAudit(engine.engineId)).toEqual([]);
            });

            it('answers not-found for an engine that does not exist, writing nothing', async () => {
                const unknown = (await createTestEngine()).engineId;
                expect(await fixture.platformEngines.find(unknown)).toBeNull();
                expect(
                    await fixture.platformEngines.suspend(unknown, adminAudit('admin.engine.suspend', unknown, NOW)),
                ).toBe('not-found');
                expect(
                    await fixture.platformEngines.unsuspend(
                        unknown,
                        adminAudit('admin.engine.unsuspend', unknown, NOW),
                    ),
                ).toBe('not-found');
                expect(await fixture.adminAudit(unknown)).toEqual([]);
            });

            it('logs a concurrent double suspension once', async () => {
                await created(orgA);
                const outcomes = await Promise.all([
                    fixture.platformEngines.suspend(
                        engine.engineId,
                        adminAudit('admin.engine.suspend', engine.engineId, NOW + 20),
                    ),
                    fixture.platformEngines.suspend(
                        engine.engineId,
                        adminAudit('admin.engine.suspend', engine.engineId, NOW + 20),
                    ),
                ]);
                expect([...outcomes].sort()).toEqual(['already-suspended', 'suspended']);
                expect(await fixture.adminAudit(engine.engineId)).toHaveLength(1);
            });
        });
    });
}
