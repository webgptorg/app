import type { Ed25519PublicKey, EngineId, Hostname } from '@ptbk/protocol';

import type { AdminAuditLog } from '../domain/auth/auth-store';
import type { AdminAuditEntry } from '../domain/auth/records';
import type { PlatformEngineStore } from '../domain/engines/platform-engine-store';
import type { OrgAuditEntryId, OrgId } from '../domain/ids';
import {
    isRemovedReason,
    LEGACY_OWNER_REVOKED,
    PLATFORM_SUSPENDED,
    REMOVED,
    type EngineRecord,
    type EngineStore,
} from '../domain/registration/engine-store';
import { LINK_CODE_LIMITS } from '../shared/link-code-limits';
import type { LinkCodeRecord, LinkCodeStore, VpsLaunchStatus } from '../domain/registration/link-code-store';

export interface StoredLinkCode extends LinkCodeRecord {
    readonly launch?: VpsLaunchStatus | null;
    readonly usedAt: number | null;
    readonly engineId: EngineId | null;
}

/** An `org_audit_log` row; `actorUserId` holds the engine's own ID when `actorKind` is `engine`. */
export interface StoredOrgAuditEntry {
    readonly id: OrgAuditEntryId;
    readonly orgId: OrgId;
    readonly actorUserId: string;
    readonly action: string;
    readonly targetType: string;
    readonly targetId: string;
    readonly createdAt: number;
    readonly actorKind: 'user' | 'engine';
}

/** An `engine_tombstones` row. */
export interface StoredTombstone {
    readonly publicKey: Ed25519PublicKey;
    readonly hostname: Hostname;
    readonly removedAt: number;
}

export interface MemoryRegistrationState {
    readonly linkCodes: Map<string, StoredLinkCode>;
    readonly engines: Map<EngineId, EngineRecord>;
    readonly orgAudit: StoredOrgAuditEntry[];
    /** Outlives the engine and its organization, as the D1 table has no foreign key. */
    readonly tombstones: Map<EngineId, StoredTombstone>;
}

export interface MemoryRegistrationStores {
    readonly linkCodes: LinkCodeStore;
    readonly engines: EngineStore;
    readonly platformEngines: PlatformEngineStore;
    readonly state: MemoryRegistrationState;
}

function redeemable(code: StoredLinkCode | undefined, orgId: OrgId | null, now: number): code is StoredLinkCode {
    return (
        code !== undefined && code.usedAt === null && now < code.expiresAt && (orgId === null || code.orgId === orgId)
    );
}

/**
 * {@link LinkCodeStore}, {@link EngineStore} and {@link PlatformEngineStore} in memory, sharing one state as the D1
 * tables share one database; the contract suite holds them to the D1 adapter's behaviour. `orgExists` stands in for the
 * foreign key to `organizations`; admin audit entries go to `adminAudit` (the auth store's log, as D1 writes them to
 * the same table) or are kept in `adminAuditEntries`.
 */
export function createMemoryRegistrationStores(deps: {
    readonly orgExists: (orgId: OrgId) => boolean;
    readonly adminAudit?: AdminAuditLog;
}): MemoryRegistrationStores & { readonly adminAuditEntries: readonly AdminAuditEntry[] } {
    const state: MemoryRegistrationState = {
        linkCodes: new Map(),
        engines: new Map(),
        orgAudit: [],
        tombstones: new Map(),
    };
    const codes = () => [...state.linkCodes.values()];
    const activeEngineCount = (orgId: OrgId) =>
        [...state.engines.values()].filter((engine) => engine.orgId === orgId && engine.status === 'active').length;

    const linkCodes: LinkCodeStore = {
        insert(record) {
            const orgCodes = codes().filter((code) => code.orgId === record.orgId);
            if (
                orgCodes.filter((code) => redeemable(code, record.orgId, record.createdAt)).length >=
                LINK_CODE_LIMITS.active
            ) {
                return Promise.resolve('link-code-limit');
            }
            const since = record.createdAt - LINK_CODE_LIMITS.windowMs;
            if (orgCodes.filter((code) => code.createdAt > since).length >= LINK_CODE_LIMITS.perHour) {
                return Promise.resolve('rate-limited');
            }
            if (!deps.orgExists(record.orgId)) {
                return Promise.reject(new Error('FOREIGN KEY constraint failed'));
            }
            if (state.linkCodes.has(record.codeHash)) {
                return Promise.reject(new Error('UNIQUE constraint failed: link_codes.code_hash'));
            }
            if (codes().some((code) => code.id === record.id)) {
                return Promise.reject(new Error('UNIQUE constraint failed: link_codes.id'));
            }
            state.linkCodes.set(record.codeHash, { ...record, usedAt: null, engineId: null });
            return Promise.resolve('inserted');
        },
        reserveVps(input) {
            const code = codes().find((c) => c.id === input.id && c.createdByUserId === input.userId);
            if (!redeemable(code, input.orgId, input.now) || code.launch) return Promise.resolve(false);
            state.linkCodes.delete(code.codeHash);
            state.linkCodes.set(input.codeHash, {
                ...code,
                codeHash: input.codeHash,
                ownerSetupCommitment: null,
                launch: { provider: input.provider, resourceId: null, startedAt: input.now },
            });
            return Promise.resolve(true);
        },
        finishVps(input, resourceId) {
            const code = state.linkCodes.get(input.codeHash);
            if (code?.id === input.id && code.orgId === input.orgId)
                state.linkCodes.set(input.codeHash, {
                    ...code,
                    launch: resourceId === null ? null : { provider: input.provider, resourceId, startedAt: input.now },
                });
            return Promise.resolve();
        },
        vpsStatus(orgId, id) {
            return Promise.resolve(codes().find((c) => c.id === id && c.orgId === orgId)?.launch ?? null);
        },
        listPending: (orgId, now) =>
            Promise.resolve(
                codes()
                    .filter((code) => redeemable(code, orgId, now))
                    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
                    .map(({ id, createdAt, expiresAt, projectName }) => ({
                        id,
                        createdAt,
                        expiresAt,
                        ...(projectName === undefined ? {} : { projectName }),
                    })),
            ),
        clearExpiredCommitments(now) {
            let cleared = 0;
            for (const code of codes()) {
                if (code.ownerSetupCommitment === null || code.expiresAt > now) continue;
                state.linkCodes.set(code.codeHash, { ...code, ownerSetupCommitment: null });
                cleared++;
            }
            return Promise.resolve(cleared);
        },
        cancel(orgId, id, now) {
            const code = codes().find((candidate) => candidate.id === id);
            if (!redeemable(code, orgId, now)) {
                return Promise.resolve('not-found');
            }
            state.linkCodes.set(code.codeHash, { ...code, expiresAt: now, ownerSetupCommitment: null });
            return Promise.resolve('cancelled');
        },
        findState(orgId, id, now, issuer) {
            const code = codes().find(
                (candidate) =>
                    candidate.id === id &&
                    candidate.orgId === orgId &&
                    (issuer === undefined || candidate.createdByUserId === issuer),
            );
            if (code === undefined) {
                return Promise.resolve(null);
            }
            if (code.engineId !== null) {
                return Promise.resolve({ kind: 'linked', engineId: code.engineId });
            }
            const { projectName } = code;
            const name = projectName === undefined ? {} : { projectName };
            return Promise.resolve(
                now < code.expiresAt
                    ? { kind: 'pending', expiresAt: code.expiresAt, ...name }
                    : { kind: 'expired', ...name },
            );
        },
        findRedeemable(codeHash, now) {
            const code = state.linkCodes.get(codeHash);
            return Promise.resolve(
                redeemable(code, null, now)
                    ? {
                          orgId: code.orgId,
                          createdByUserId: code.createdByUserId,
                          ownerSetupCommitment: code.ownerSetupCommitment,
                          ...(code.projectName === undefined ? {} : { projectName: code.projectName }),
                      }
                    : null,
            );
        },
        redeemForNewEngine(codeHash, engine, maxActiveEngines) {
            const code = state.linkCodes.get(codeHash);
            if (
                !redeemable(code, engine.orgId, engine.createdAt) ||
                state.engines.has(engine.engineId) ||
                (maxActiveEngines !== null && activeEngineCount(engine.orgId) >= maxActiveEngines)
            ) {
                return Promise.resolve('conflict');
            }
            state.linkCodes.set(codeHash, {
                ...code,
                usedAt: engine.createdAt,
                engineId: engine.engineId,
                ownerSetupCommitment: null,
            });
            state.engines.set(engine.engineId, engine);
            return Promise.resolve('redeemed');
        },
        redeemForExistingEngine(codeHash, refresh) {
            const code = state.linkCodes.get(codeHash);
            const engine = state.engines.get(refresh.engineId);
            if (
                !redeemable(code, refresh.orgId, refresh.now) ||
                engine?.orgId !== refresh.orgId ||
                engine.status !== 'active'
            ) {
                return Promise.resolve('conflict');
            }
            state.linkCodes.set(codeHash, {
                ...code,
                usedAt: refresh.now,
                engineId: refresh.engineId,
                ownerSetupCommitment: null,
            });
            state.engines.set(refresh.engineId, {
                ...engine,
                mode: refresh.mode,
                engineVersion: refresh.engineVersion,
                updatedAt: refresh.now,
            });
            return Promise.resolve('redeemed');
        },
    };

    const settleLegacyRemoval = (engineId: EngineId): void => {
        const engine = state.engines.get(engineId);
        if (engine?.status !== 'suspended' || engine.statusReason !== LEGACY_OWNER_REVOKED) {
            return;
        }
        state.engines.set(engineId, { ...engine, statusReason: REMOVED });
        if (!state.tombstones.has(engineId)) {
            state.tombstones.set(engineId, {
                publicKey: engine.publicKey,
                hostname: engine.hostname,
                removedAt: engine.updatedAt,
            });
        }
    };

    const engines: EngineStore = {
        countActive: (orgId) => Promise.resolve(activeEngineCount(orgId)),
        listForOrg: (orgId) =>
            Promise.resolve(
                [...state.engines.values()]
                    .filter((engine) => engine.orgId === orgId)
                    .sort((a, b) => a.createdAt - b.createdAt || (a.engineId < b.engineId ? -1 : 1)),
            ),
        findInOrg(orgId, engineId) {
            const engine = state.engines.get(engineId);
            return Promise.resolve(engine?.orgId === orgId ? engine : null);
        },
        remove(orgId, engineId, removal) {
            const engine = state.engines.get(engineId);
            if (engine?.orgId !== orgId) {
                return Promise.resolve('not-found');
            }
            if (engine.status === 'suspended' && isRemovedReason(engine.statusReason)) {
                settleLegacyRemoval(engineId);
                return Promise.resolve('already-removed');
            }
            state.engines.set(engineId, {
                ...engine,
                status: 'suspended',
                statusReason: REMOVED,
                updatedAt: removal.at,
            });
            if (!state.tombstones.has(engineId)) {
                state.tombstones.set(engineId, {
                    publicKey: engine.publicKey,
                    hostname: engine.hostname,
                    removedAt: removal.at,
                });
            }
            state.orgAudit.push({
                id: removal.id,
                orgId,
                actorUserId: removal.actor.kind === 'user' ? removal.actor.userId : engineId,
                action: 'engine.remove',
                targetType: 'engine',
                targetId: engineId,
                createdAt: removal.at,
                actorKind: removal.actor.kind,
            });
            return Promise.resolve('removed');
        },
        rename(orgId, engineId, label, audit) {
            const engine = state.engines.get(engineId);
            if (engine?.orgId !== orgId) {
                return Promise.resolve('not-found');
            }
            if (engine.label === label) {
                return Promise.resolve('unchanged');
            }
            state.engines.set(engineId, { ...engine, label, updatedAt: audit.at });
            state.orgAudit.push({
                id: audit.id,
                orgId,
                actorUserId: audit.actorUserId,
                action: 'engine.rename',
                targetType: 'engine',
                targetId: engineId,
                createdAt: audit.at,
                actorKind: 'user',
            });
            return Promise.resolve('renamed');
        },
        findForRegistration: (engineId) => Promise.resolve(state.engines.get(engineId) ?? null),
        isTombstoned: (engineId) => Promise.resolve(state.tombstones.has(engineId)),
        settleLegacyRemoval(engineId) {
            settleLegacyRemoval(engineId);
            return Promise.resolve();
        },
    };

    const adminAuditEntries: AdminAuditEntry[] = [];
    const appendAudit = (entry: AdminAuditEntry): Promise<void> => {
        if (deps.adminAudit !== undefined) {
            return deps.adminAudit.append(entry);
        }
        adminAuditEntries.push(entry);
        return Promise.resolve();
    };

    const platformEngines: PlatformEngineStore = {
        find: (engineId) => Promise.resolve(state.engines.get(engineId) ?? null),
        async suspend(engineId, audit) {
            const engine = state.engines.get(engineId);
            if (engine === undefined) {
                return 'not-found';
            }
            if (engine.status !== 'active') {
                return 'already-suspended';
            }
            // Changed before the audit write yields, as D1's transaction would, so a concurrent call sees it.
            state.engines.set(engineId, {
                ...engine,
                status: 'suspended',
                statusReason: PLATFORM_SUSPENDED,
                updatedAt: audit.createdAt,
            });
            await appendAudit(audit);
            return 'suspended';
        },
        async unsuspend(engineId, audit) {
            const engine = state.engines.get(engineId);
            if (engine === undefined) {
                return 'not-found';
            }
            if (engine.status === 'suspended' && isRemovedReason(engine.statusReason)) {
                return 'removed';
            }
            if (engine.status !== 'suspended' || engine.statusReason !== PLATFORM_SUSPENDED) {
                return 'not-suspended';
            }
            state.engines.set(engineId, {
                ...engine,
                status: 'active',
                statusReason: null,
                updatedAt: audit.createdAt,
            });
            await appendAudit(audit);
            return 'unsuspended';
        },
    };

    return { linkCodes, engines, platformEngines, state, adminAuditEntries };
}
