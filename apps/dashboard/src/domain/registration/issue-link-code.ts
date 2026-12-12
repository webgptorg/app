import { generateLinkCode, type LinkCode, type OwnerSetupCommitment } from '@ptbk/protocol';

import type { EngineLabel } from '../../shared/engine-label';
import { sha256Hex } from '../auth/secrets';
import { newLinkCodeId, type LinkCodeId, type OrgId, type UserId } from '../ids';
import type { Clock } from '../ports/clock';
import type { Random } from '../ports/random';
import type { EngineCreationPolicy, EntitlementDenial } from './engine-creation-policy';
import type { LinkCodeInsertOutcome, LinkCodeStore } from './link-code-store';

/**
 * The default and the longest a deployment may configure (`LINK_CODE_TTL_S`): 30 days, because people install the
 * engine later, not in the same sitting. Single use, cancel and the fingerprint check bound what a leaked code can do.
 */
export const LINK_CODE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface IssueLinkCodeDeps {
    readonly linkCodes: Pick<LinkCodeStore, 'insert'>;
    readonly policy: Pick<EngineCreationPolicy, 'checkEligibility'>;
    readonly random: Random;
    readonly clock: Clock;
    readonly linkCodeTtlMs: number;
}

export type IssueLinkCodeOutcome =
    | {
          readonly kind: 'issued';
          readonly linkCodeId: LinkCodeId;
          readonly linkCode: LinkCode;
          readonly expiresAt: number;
      }
    | { readonly kind: 'denied'; readonly reason: EntitlementDenial | Exclude<LinkCodeInsertOutcome, 'inserted'> };

/**
 * The plaintext code exists only in this answer; the store keeps its SHA-256. `ownerSetupCommitment` comes from the
 * pairing tab (ADR 0023) and is stored as given, for the engine that redeems the code.
 */
export async function issueLinkCode(
    deps: IssueLinkCodeDeps,
    issuer: { readonly orgId: OrgId; readonly userId: UserId },
    ownerSetupCommitment: OwnerSetupCommitment | null,
    signal: AbortSignal,
    projectName?: EngineLabel,
): Promise<IssueLinkCodeOutcome> {
    const decision = await deps.policy.checkEligibility(issuer.orgId, signal);
    if (decision.kind === 'denied') {
        return decision;
    }
    // The protocol's Random wants bytes over a plain ArrayBuffer; a copy gives exactly that.
    const linkCode = generateLinkCode({ bytes: (length) => new Uint8Array(deps.random.bytes(length)) });
    const now = deps.clock.nowMs();
    const expiresAt = now + deps.linkCodeTtlMs;
    const linkCodeId = newLinkCodeId(deps.random);
    const inserted = await deps.linkCodes.insert({
        id: linkCodeId,
        codeHash: await sha256Hex(linkCode),
        orgId: issuer.orgId,
        createdByUserId: issuer.userId,
        createdAt: now,
        expiresAt,
        ownerSetupCommitment,
        ...(projectName === undefined ? {} : { projectName }),
    });
    if (inserted !== 'inserted') return { kind: 'denied', reason: inserted };
    return { kind: 'issued', linkCodeId, linkCode, expiresAt };
}
