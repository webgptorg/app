import type { EngineId } from '@ptbk/protocol';

import type { OrgId } from '../ids';
import { newOrgAuditEntryId } from '../ids';
import type { Notifications } from '../notifications/notifications';
import type { Clock } from '../ports/clock';
import type { Logger } from '../ports/logger';
import type { Random } from '../ports/random';
import type { EngineStore, RemovalActor, RemoveOutcome } from '../registration/engine-store';
import type { UsageRecorder } from '../usage/usage-recorder';

export interface RemoveEngineDeps {
    readonly engines: Pick<EngineStore, 'remove'>;
    readonly notifications: Pick<Notifications, 'notify'>;
    readonly usage: UsageRecorder;
    readonly clock: Clock;
    readonly random: Random;
    readonly logger: Logger;
}

export interface RemoveEngineInput {
    /** The organization the actor acts in: the session's for a person, the engine's own for its unlink. */
    readonly orgId: OrgId;
    readonly engineId: EngineId;
    readonly actor: RemovalActor;
}

const NOTIFY_TIMEOUT_MS = 10_000;

/**
 * The one removal (ADR 0028), from the dashboard or by the engine's unlink: the engine is removed for good, its identity
 * tombstoned and the removal audited, all or nothing; then, after the response (`defer`), the org's owners and admins
 * and the team's admins are told and the usage event recorded. Its team stays (ADR 0026). A second removal writes
 * nothing and tells nobody.
 */
export async function removeEngine(
    deps: RemoveEngineDeps,
    input: RemoveEngineInput,
    defer: (task: Promise<unknown>) => void,
): Promise<RemoveOutcome> {
    const { orgId, engineId, actor } = input;
    const outcome = await deps.engines.remove(orgId, engineId, {
        id: newOrgAuditEntryId(deps.random),
        actor,
        at: deps.clock.nowMs(),
    });
    if (outcome !== 'removed') {
        return outcome;
    }
    const via = actor.kind === 'user' ? 'removed' : 'unlinked';
    deps.logger.info('engines.removed', { engineId, via });
    defer(
        deps.usage.record([
            {
                event: 'engine.removed',
                orgId,
                userId: actor.kind === 'user' ? actor.userId : null,
                engineId,
                props: { via },
            },
        ]),
    );
    defer(tell(deps, orgId, engineId, via));
    return outcome;
}

/** Best effort: the removal already happened, so a lost notification must not fail it. Logged by kind only. */
async function tell(
    deps: Pick<RemoveEngineDeps, 'notifications' | 'logger'>,
    orgId: OrgId,
    engineId: EngineId,
    via: 'removed' | 'unlinked',
): Promise<void> {
    try {
        await deps.notifications.notify(
            'project-removed',
            { orgId, engineId },
            { kind: via },
            AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
        );
    } catch (error) {
        deps.logger.error('notifications.notify-failed', {
            kind: 'project-removed',
            error: error instanceof Error ? error.name : 'unknown',
        });
    }
}
