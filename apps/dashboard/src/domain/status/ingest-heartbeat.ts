import {
    ed25519PublicKeyToBytes,
    HEARTBEAT_MAX_BODY_BYTES,
    Timestamp,
    verifyHeartbeat,
    type Bytes,
    type EngineId,
    type HeartbeatVerification,
    type SuspensionReason,
} from '@ptbk/protocol';

import { LEGACY_OWNER_REVOKED, suspensionReason, type EngineStore } from '../registration/engine-store';

import type { Clock } from '../ports/clock';
import type { Logger } from '../ports/logger';
import type { EngineStatusDirectory } from './engine-status-directory';
import type { HeartbeatEngine, HeartbeatEngineReader } from './heartbeat-engine-reader';

export interface IngestHeartbeatDeps {
    readonly heartbeatEngines: HeartbeatEngineReader;
    readonly engineStatus: EngineStatusDirectory;
    readonly engines: Pick<EngineStore, 'settleLegacyRemoval'>;
    readonly clock: Clock;
    readonly logger: Logger;
}

export type HeartbeatIngestOutcome =
    | HeartbeatVerification
    | { readonly kind: 'unknown-engine' }
    /** `reason` only for a heartbeat signed by the engine's key; null for one that is not. */
    | { readonly kind: 'engine-suspended'; readonly reason: SuspensionReason | null };

interface HeartbeatInput {
    readonly engineId: EngineId;
    readonly rawBody: Bytes;
    readonly signatureHeader: string | null;
}

/**
 * The Worker's half of a heartbeat: unknown and suspended engines stop here, so only registered, active engines wake
 * their object, which verifies the heartbeat against its stored `seq`. A suspended engine learns why (ADR 0028), so a
 * removed one can stop beating while a platform suspension keeps it waiting for the lift; only the engine itself
 * learns it, from a heartbeat its key signed.
 */
export async function ingestHeartbeat(
    deps: IngestHeartbeatDeps,
    input: HeartbeatInput,
): Promise<HeartbeatIngestOutcome> {
    const receivedAt = deps.clock.nowMs();
    const engine = await deps.heartbeatEngines.findEngine(input.engineId);
    const reason = engine === null ? null : suspensionReason(engine);
    const outcome: HeartbeatIngestOutcome =
        engine === null
            ? { kind: 'unknown-engine' }
            : reason !== null
              ? await refuseSuspended(deps, input, engine, reason, receivedAt)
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

async function refuseSuspended(
    deps: IngestHeartbeatDeps,
    input: HeartbeatInput,
    engine: HeartbeatEngine,
    reason: SuspensionReason,
    receivedAt: number,
): Promise<HeartbeatIngestOutcome> {
    if (!(await signedByEngine(input, engine, receivedAt))) {
        return { kind: 'engine-suspended', reason: null };
    }
    if (engine.statusReason === LEGACY_OWNER_REVOKED) {
        await deps.engines.settleLegacyRemoval(input.engineId);
    }
    return { kind: 'engine-suspended', reason };
}

/** The signature alone: a suspended engine's `seq` and clock no longer matter, only that its key signed these bytes. */
async function signedByEngine(input: HeartbeatInput, engine: HeartbeatEngine, receivedAt: number): Promise<boolean> {
    if (input.rawBody.length > HEARTBEAT_MAX_BODY_BYTES) {
        return false;
    }
    const verified = await verifyHeartbeat({
        rawBody: input.rawBody,
        signatureHeader: input.signatureHeader,
        engineId: input.engineId,
        publicKey: ed25519PublicKeyToBytes(engine.publicKey),
        lastSeq: null,
        now: Timestamp.parse(new Date(receivedAt).toISOString()),
    });
    return verified.kind !== 'bad-signature-header' && verified.kind !== 'bad-signature';
}
