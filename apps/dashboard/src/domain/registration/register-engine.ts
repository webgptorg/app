import {
    defaultHostname,
    deriveEngineId,
    ed25519PublicKeyToBytes,
    verifyRegistration,
    type EngineId,
    type Hostname,
    type OwnerSetupCommitment,
    type RegisterEngineRequest,
    type RegisterEngineResponse,
    type SuspensionReason,
} from '@ptbk/protocol';

import type { AccountStore } from '../auth/auth-store';
import { sha256Hex } from '../auth/secrets';
import type { Clock } from '../ports/clock';
import type { Logger } from '../ports/logger';
import type { EngineCreationPolicy } from './engine-creation-policy';
import { LEGACY_OWNER_REVOKED, suspensionReason, type EngineStore } from './engine-store';
import type { LinkCodeStore } from './link-code-store';
import { suggestOwnerDisplayName } from './owner-display-name';
import { newTeamId, type OrgId } from '../ids';
import type { Random } from '../ports/random';
import type { MemberKeySource } from '../teams/member-key';
import type { TeamStore } from '../teams/team-store';
import type { EngineLabel } from '../../shared/engine-label';
import { teamNameSchema } from '../../shared/team-name';

export interface RegisterEngineDeps {
    readonly store?: Pick<AccountStore, 'findUser'>;
    readonly linkCodes: Pick<LinkCodeStore, 'findRedeemable' | 'redeemForNewEngine' | 'redeemForExistingEngine'>;
    readonly engines: Pick<EngineStore, 'findForRegistration' | 'isTombstoned' | 'settleLegacyRemoval'>;
    /** Every engine belongs to a team (ADR 0018); a new one joins the team its link code named. */
    readonly teams: Pick<TeamStore, 'bindNewEngine'>;
    readonly random: Random;
    /** Its public half goes into the response, for the engine to pin (ADR 0018). */
    readonly memberKey: MemberKeySource;
    readonly policy: Pick<EngineCreationPolicy, 'checkRegistration'>;
    readonly clock: Clock;
    readonly logger: Logger;
    readonly engineDomain: Hostname;
    /** Every relay's hostname, in configuration order; the engine dials them all (D-01's `relays`). */
    readonly relays: readonly Hostname[];
}

export type RegisterOutcome =
    | {
          readonly kind: 'registered';
          readonly response: RegisterEngineResponse;
          readonly orgId: OrgId;
          /** The key was registered before: an engine that lost its local registration linked again. */
          readonly relinked: boolean;
      }
    /** One outcome for an unknown, expired and used code, so registration is no oracle for codes. */
    | { readonly kind: 'invalid-link-code' }
    | { readonly kind: 'bad-signature' }
    /** Removed (ADR 0028), in this or any organization, or suspended by a platform admin; `reason` says which. */
    | { readonly kind: 'engine-suspended'; readonly reason: SuspensionReason }
    /** The key's engine ID belongs to another organization; the code stays unused. */
    | { readonly kind: 'engine-exists' }
    | { readonly kind: 'not-entitled' }
    | { readonly kind: 'engine-limit' };

/** A lost race is retried once against fresh state: the winner's engine or used code then answers properly. */
const ATTEMPTS = 2;

/** Without a member key the engine pins none, and refuses every ticket and revocation until it re-registers. */
async function registered(
    deps: RegisterEngineDeps,
    engine: { readonly engineId: EngineId; readonly hostname: Hostname; readonly orgId: OrgId },
    ownerSetupCommitment: OwnerSetupCommitment | null,
    relinked: boolean,
    ownerDisplayNameSuggestion?: string,
): Promise<RegisterOutcome> {
    const { engineId, hostname, orgId } = engine;
    const memberKey = (await deps.memberKey())?.publicKey ?? null;
    return {
        kind: 'registered',
        response: {
            engineId,
            hostname,
            relays: [...deps.relays],
            memberKey,
            ownerSetupCommitment,
            ...(ownerDisplayNameSuggestion === undefined ? {} : { ownerDisplayNameSuggestion }),
        },
        orgId,
        relinked,
    };
}

async function attempt(
    deps: RegisterEngineDeps,
    request: RegisterEngineRequest,
    engineId: EngineId,
    codeHash: string,
    signal: AbortSignal,
): Promise<RegisterOutcome | 'conflict'> {
    const now = deps.clock.nowMs();
    // The commitment read here is answered only if this attempt's redemption wins, and that write nulls it: once.
    const redeemable = await deps.linkCodes.findRedeemable(codeHash, now);
    if (redeemable === null) {
        return { kind: 'invalid-link-code' };
    }
    const { orgId, ownerSetupCommitment } = redeemable;
    // A removed identity never comes back, whichever organization asks and even once its own is gone (ADR 0028).
    if (await deps.engines.isTombstoned(engineId)) {
        return { kind: 'engine-suspended', reason: 'removed' };
    }
    const existing = await deps.engines.findForRegistration(engineId);
    if (existing !== null) {
        const reason = suspensionReason(existing);
        if (reason !== null) {
            if (existing.statusReason === LEGACY_OWNER_REVOKED) {
                await deps.engines.settleLegacyRemoval(engineId);
            }
            return { kind: 'engine-suspended', reason };
        }
        if (existing.orgId !== orgId) {
            return { kind: 'engine-exists' };
        }
        // The signature proves the key and the code proves the organization's intent: an engine that lost its local
        // registration but kept its key re-links, and its signed version and mode replace the stored ones.
        const refreshed = await deps.linkCodes.redeemForExistingEngine(codeHash, {
            engineId,
            orgId,
            mode: request.mode,
            engineVersion: request.engineVersion,
            now,
        });
        if (refreshed === 'conflict') {
            return 'conflict';
        }
        // An engine registered before teams, or whose binding was cut short, gets its team now.
        await bindTeam(deps, engineId, existing.hostname, existing.label, now);
        return registered(deps, { engineId, hostname: existing.hostname, orgId }, ownerSetupCommitment, true);
    }
    const decision = await deps.policy.checkRegistration(orgId, signal);
    if (decision.kind === 'denied') {
        return { kind: decision.reason };
    }
    const hostname = defaultHostname(engineId, deps.engineDomain);
    const label = redeemable.projectName ?? null;
    const created = await deps.linkCodes.redeemForNewEngine(
        codeHash,
        {
            engineId,
            orgId,
            publicKey: request.enginePublicKey,
            hostname,
            mode: request.mode,
            engineVersion: request.engineVersion,
            status: 'active',
            statusReason: null,
            createdAt: now,
            updatedAt: now,
            label,
        },
        decision.maxActiveEngines,
    );
    if (created === 'conflict') {
        return 'conflict';
    }
    await bindTeam(deps, engineId, hostname, label, now);
    // The creator may not be the eventual passkey holder. This is only an editable hint, not an account binding.
    const creator = await deps.store?.findUser(redeemable.createdByUserId).catch(() => null);
    return registered(
        deps,
        { engineId, hostname, orgId },
        ownerSetupCommitment,
        false,
        suggestOwnerDisplayName(creator ?? null),
    );
}

/** An engine whose code named no team gets its own, only after it has registered. */
function bindTeam(
    deps: RegisterEngineDeps,
    engineId: EngineId,
    hostname: Hostname,
    label: EngineLabel | null,
    now: number,
): Promise<void> {
    return deps.teams.bindNewEngine(engineId, {
        teamId: newTeamId(deps.random),
        // A hostname under a long engine domain may not fit a team name; the engine ID always does.
        name: teamNameSchema.safeParse(label ?? hostname).data ?? teamNameSchema.parse(engineId),
        at: now,
    });
}

async function resolve(deps: RegisterEngineDeps, request: RegisterEngineRequest, signal: AbortSignal) {
    // Proof of key possession comes before anything reads the link code, so a stolen code alone learns nothing.
    if (!verifyRegistration(request)) {
        return { outcome: { kind: 'bad-signature' } as const, engineId: null };
    }
    const engineId = await deriveEngineId(ed25519PublicKeyToBytes(request.enginePublicKey));
    const codeHash = await sha256Hex(request.linkCode);
    for (let attempts = 1; ; attempts++) {
        const outcome = await attempt(deps, request, engineId, codeHash, signal);
        if (outcome !== 'conflict') {
            return { outcome, engineId };
        }
        if (attempts === ATTEMPTS) {
            return { outcome: { kind: 'invalid-link-code' } as const, engineId };
        }
    }
}

/**
 * C-03's registration (spec, Pairing and identity): links the engine whose key signed the request to the link code's
 * organization. Logs the engine ID and the outcome only, never the code or its hash.
 */
export async function registerEngine(
    deps: RegisterEngineDeps,
    request: RegisterEngineRequest,
    signal: AbortSignal,
): Promise<RegisterOutcome> {
    const { outcome, engineId } = await resolve(deps, request, signal);
    deps.logger.info('engine.registration', {
        outcome: outcome.kind,
        ...(engineId === null ? {} : { engineId }),
    });
    return outcome;
}
