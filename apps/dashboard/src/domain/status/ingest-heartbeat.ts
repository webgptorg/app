import type { Bytes, EngineId, HeartbeatVerification, SuspensionReason } from '@ptbk/protocol';

import { suspensionReason } from '../registration/engine-store';

import type { Clock } from '../ports/clock';
import type { Logger } from '../ports/logger';
import type { EngineStatusDirectory } from './engine-status-directory';
import type { HeartbeatEngineReader } from './heartbeat-engine-reader';

export interface IngestHeartbeatDeps {
    readonly heartbeatEngines: HeartbeatEngineReader;
    readonly engineStatus: EngineStatusDirectory;
    readonly clock: Clock;
    readonly logger: Logger;
}

export type HeartbeatIngestOutcome =
    | HeartbeatVerification
    | { readonly kind: 'unknown-engine' }
    | { readonly kind: 'engine-suspended'; readonly reason: SuspensionReason };

/**
 * The Worker's half of a heartbeat: unknown and suspended engines stop here, so only registered, active engines wake
 * their object, which verifies the heartbeat against its stored `seq`. A suspended engine learns why (ADR 0028), so a
 * removed one can stop beating while a platform suspension keeps it waiting for the lift.
 */
export async function ingestHeartbeat(
    deps: IngestHeartbeatDeps,
    input: { readonly engineId: EngineId; readonly rawBody: Bytes; readonly signatureHeader: string | null },
): Promise<HeartbeatIngestOutcome> {
    const receivedAt = deps.clock.nowMs();
    const engine = await deps.heartbeatEngines.findEngine(input.engineId);
    const reason = engine === null ? null : suspensionReason(engine);
    const outcome: HeartbeatIngestOutcome =
        engine === null
            ? { kind: 'unknown-engine' }
            : reason !== null
              ? { kind: 'engine-suspended', reason }
              : await deps.engineStatus.recordHeartbeat({
                    engineId: input.engineId,
                    orgId: engine.orgId,
                    publicKey: engine.publicKey,
                    rawBody: input.rawBody,
                    signatureHeader: input.signatureHeader,
                    receivedAt,
                });
    // Accepted heartbeats arrive every minute from every engine; only refusals are worth a log line.
    if (outcome.kind !== 'accepted') {
        deps.logger.warn('heartbeat.refused', { engineId: input.engineId, outcome: outcome.kind });
    }
    return outcome;
}
