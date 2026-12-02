import type {
    Ed25519PublicKey,
    EngineId,
    EngineVersion,
    Hostname,
    RegistrationMode,
    SuspensionReason,
} from '@ptbk/protocol';

import type { EngineLabel } from '../../shared/engine-label';
import type { OrgAuditEntryId, OrgId, UserId } from '../ids';

export type EngineStatus = 'active' | 'suspended';

/**
 * `status_reason` of a removed engine (ADR 0028), from the dashboard or by its own unlink: permanent, never lifted by
 * an admin unsuspend (I-05), and its identity is tombstoned. Rows from before were `owner-revoked`, migrated to this.
 */
export const REMOVED = 'removed';

/**
 * What an owner's revocation wrote before ADR 0028. Migration 0022 rewrites these rows, but the Worker still running the
 * old code during a deploy can write one after it ran, so it reads as {@link REMOVED} everywhere, and the next removal
 * or heartbeat of that engine rewrites it and writes the tombstone it lacks.
 */
export const LEGACY_OWNER_REVOKED = 'owner-revoked';

/** Every `status_reason` that means removed, for SQL `IN` lists. */
export const REMOVED_REASONS = [REMOVED, LEGACY_OWNER_REVOKED] as const;

export function isRemovedReason(statusReason: string | null): boolean {
    return statusReason === REMOVED || statusReason === LEGACY_OWNER_REVOKED;
}

/** `status_reason` of an engine a platform admin suspended (I-05); the admin's own words go to the audit log only. */
export const PLATFORM_SUSPENDED = 'platform-suspended';

/** Why the dashboard refuses a suspended engine, as the protocol's `reason` says it; null for an active one. */
export function suspensionReason(engine: Pick<EngineRecord, 'status' | 'statusReason'>): SuspensionReason | null {
    if (engine.status === 'active') {
        return null;
    }
    return isRemovedReason(engine.statusReason) ? 'removed' : 'suspended';
}

/** The `org_audit_log` entry a rename writes with it. */
export interface OrgEngineAudit {
    readonly id: OrgAuditEntryId;
    readonly actorUserId: UserId;
    readonly at: number;
}

/** Who removed an engine: a person in the dashboard, or the engine itself with `ptbk unlink` (ADR 0028). */
export type RemovalActor = { readonly kind: 'user'; readonly userId: UserId } | { readonly kind: 'engine' };

/** The `org_audit_log` entry a removal writes with it; an engine actor is logged under its own ID. */
export interface EngineRemoval {
    readonly id: OrgAuditEntryId;
    readonly actor: RemovalActor;
    readonly at: number;
}

export type RemoveOutcome = 'removed' | 'already-removed' | 'not-found';

export type RenameOutcome = 'renamed' | 'unchanged' | 'not-found';

/** A registered engine: its key and what derives from it, the mode and version it signed, and our status for it. */
export interface EngineRecord {
    readonly engineId: EngineId;
    readonly orgId: OrgId;
    readonly publicKey: Ed25519PublicKey;
    readonly hostname: Hostname;
    readonly mode: RegistrationMode;
    readonly engineVersion: EngineVersion;
    readonly status: EngineStatus;
    /** Why a suspended engine is suspended: {@link REMOVED} (ADR 0028) or {@link PLATFORM_SUSPENDED} (I-05). */
    readonly statusReason: string | null;
    readonly createdAt: number;
    readonly updatedAt: number;
    /** The owner's own name for it, typed in the dashboard; null until they give one. */
    readonly label: EngineLabel | null;
}

/** Engines in D1. Organization-facing reads take the `orgId` first and never see another organization's engines. */
export interface EngineStore {
    /** Engines of the organization that count against `engines.max`. */
    countActive(orgId: OrgId): Promise<number>;
    /** The organization's engines, oldest first. */
    listForOrg(orgId: OrgId): Promise<readonly EngineRecord[]>;
    /** Null for an engine of another organization, exactly as for one that does not exist. */
    findInOrg(orgId: OrgId, engineId: EngineId): Promise<EngineRecord | null>;
    /**
     * Marks the engine {@link REMOVED}, tombstones its identity and appends the `engine.remove` audit entry with its
     * actor, all or nothing. A platform suspension becomes a removal; an engine already removed stays as it is and gets
     * no second entry or tombstone, apart from settling a {@link LEGACY_OWNER_REVOKED} row.
     */
    remove(orgId: OrgId, engineId: EngineId, removal: EngineRemoval): Promise<RemoveOutcome>;
    /**
     * Sets or clears the owner's label and appends the `engine.rename` audit entry, all or nothing; the same label again
     * changes nothing and logs nothing. The entry records who renamed which engine, never the label.
     */
    rename(orgId: OrgId, engineId: EngineId, label: EngineLabel | null, audit: OrgEngineAudit): Promise<RenameOutcome>;
    /**
     * Registration only, and the one unscoped read: the engine ID is the key's hash, so the caller has just proved it
     * holds that key, and must learn whether another organization already has it.
     */
    findForRegistration(engineId: EngineId): Promise<EngineRecord | null>;
    /** Whether the ID was removed (ADR 0028), in any organization, including one deleted since: it never comes back. */
    isTombstoned(engineId: EngineId): Promise<boolean>;
    /**
     * Rewrites a {@link LEGACY_OWNER_REVOKED} row to {@link REMOVED} and writes its tombstone (removed at its
     * `updated_at`), as migration 0022 does; nothing for any other engine. Idempotent, and writes no audit entry: the
     * revocation already has one.
     */
    settleLegacyRemoval(engineId: EngineId): Promise<void>;
}
