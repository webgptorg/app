import type { EngineVersion, HeartbeatAck, HeartbeatAttention, SuspensionReason, Timestamp } from '@ptbk/protocol';

import type { Clock } from '../clock';
import type { DashboardApi, DashboardProblem } from '../dashboard/dashboard-api';
import type { EngineIdentity } from '../identity/engine-identity';
import { signerOf } from '../identity/engine-identity';
import type { Logger } from '../logger';
import { buildSignedHeartbeat, isoSeconds } from './build-heartbeat';
import type { EngineStatsSource } from './engine-stats-source';
import type { SeqStore } from './seq-store';
import type { SystemStats } from './system-stats';

export const DEFAULT_HEARTBEAT_INTERVAL_S = 60;
/** How often the loop looks whether setup just finished, so the dashboard learns it within seconds. */
export const SETUP_CHECK_MS = 1_000;
const STALE_TIMESTAMP_CODE = 'stale-timestamp';
const ENGINE_SUSPENDED_CODE = 'engine-suspended';

export interface LastHeartbeat {
    readonly sentAt: Timestamp;
    /** The exact text sent, byte for byte. */
    readonly body: string;
    /** The exact `Ptbk-Signature` header value sent with it. */
    readonly signature: string;
}

export interface ClockSkew {
    /** Local clock minus the dashboard's `serverTime`: negative when the engine's clock is behind. */
    readonly seconds: number;
    readonly measuredAt: Timestamp;
}

/** How the dashboard answered the last beat; `status` is the HTTP status when there was one. */
export interface HeartbeatAnswer {
    readonly kind: 'accepted' | 'refused' | 'unavailable';
    readonly status: number | null;
}

/** What the owner sees about the heartbeat: everything the dashboard learns, and whether our clock is off. */
export interface HeartbeatStatus {
    readonly lastHeartbeat: LastHeartbeat | null;
    /** Null while unknown: no stale-timestamp answer, one without `serverTime`, or accepted since. */
    readonly clockSkew: ClockSkew | null;
    /** Null until the first beat is answered (or fails). */
    readonly lastAnswer: HeartbeatAnswer | null;
}

export interface HeartbeatLoopDeps {
    readonly clock: Clock;
    readonly logger: Logger;
    readonly api: DashboardApi;
    readonly seqs: SeqStore;
    readonly system: SystemStats;
    readonly engine: EngineStatsSource;
    readonly identity: EngineIdentity;
    readonly version: EngineVersion;
    readonly intervalS: number;
    readonly startedAtMs: number;
    /** Every change of the status (each body as it goes out, each skew measured or cleared), for the security panel. */
    readonly onStatus?: (status: HeartbeatStatus) => void;
    /** Teams (ADR 0018): while `enabled()`, beats are v2 with these facts, and replies' revocations go to `apply`. */
    readonly teams?: HeartbeatTeams;
    /** Whether the pairing tab may send the owner to `/setup` now (ADR 0023); beats carry `ownerHandoff` while true. */
    readonly ownerHandoff?: () => boolean;
    /** Unseen notification counts for v2 beats (ADR 0027); `null` while the owner keeps them off. */
    readonly attention?: () => readonly HeartbeatAttention[] | null;
    /**
     * A beat was refused with `engine-suspended` (ADR 0028); a missing `reason` reads as `suspended`. After `removed`
     * the loop has stopped itself for good and never beats again.
     */
    readonly onSuspended?: (reason: SuspensionReason) => void;
}

export interface HeartbeatTeams {
    enabled(): boolean;
    /** Brings approvals and removals up to date before the counts and acks are read. */
    settle(): Promise<void>;
    pendingRequests(): number;
    acks(): readonly HeartbeatAck[];
    /** The dashboard accepted a beat carrying these acks. */
    acked(ids: readonly string[]): void;
    applyRevocations(tokens: readonly string[]): Promise<void>;
}

export interface HeartbeatLoop {
    /** Sends the first beat now, then one every interval. */
    start(): void;
    /**
     * One beat now, outside the interval, for a change the dashboard waits on (the owner's first passkey; setup
     * finishing, which the loop notices by itself within `SETUP_CHECK_MS`). Nothing
     * before `start` or after `stop`. A beat in flight was built before the change, so one more follows it; the
     * interval's schedule stays as it was.
     */
    beatNow(): void;
    /** Stops the timer and aborts a beat in flight. */
    stop(): Promise<void>;
    status(): HeartbeatStatus;
}

/**
 * One signed beat per interval, driven by the `Clock`. A failed send is logged with its status code only and not
 * retried; a missed beat is not backfilled, and a beat still in flight when the next one is due makes that one skip.
 * The `seq` is persisted before the body is built, so a crash or an unreachable dashboard never reuses one.
 */
export function createHeartbeatLoop(deps: HeartbeatLoopDeps): HeartbeatLoop {
    const { clock, logger } = deps;
    const intervalMs = deps.intervalS * 1000;
    const signer = signerOf(deps.identity);
    let status: HeartbeatStatus = Object.freeze({ lastHeartbeat: null, clockSkew: null, lastAnswer: null });
    let cancelTimer: (() => void) | null = null;
    let cancelSetupCheck: (() => void) | null = null;
    let lastSetup = deps.engine.setup();
    let lastHandoff = false;
    let inFlight: Promise<void> | null = null;
    let beatAfterInFlight = false;
    let abort = new AbortController();
    let removed = false;

    function setStatus(patch: Partial<HeartbeatStatus>): void {
        status = Object.freeze({ ...status, ...patch });
        deps.onStatus?.(status);
    }

    function recordSkew(problem: DashboardProblem | null): void {
        if (problem?.code !== STALE_TIMESTAMP_CODE) return;
        if (problem.serverTime === null) {
            setStatus({ clockSkew: null });
            return;
        }
        const nowMs = clock.nowMs();
        const seconds = Math.round((nowMs - Date.parse(problem.serverTime)) / 1000);
        setStatus({ clockSkew: Object.freeze({ seconds, measuredAt: isoSeconds(nowMs) }) });
        logger.warn('heartbeat.clock-skew', { seconds });
    }

    async function beat(signal: AbortSignal): Promise<void> {
        const seq = await deps.seqs.next();
        const teams = deps.teams?.enabled() === true ? deps.teams : null;
        await teams?.settle();
        const acks = teams?.acks() ?? [];
        const attention = teams === null ? null : (deps.attention?.() ?? null);
        const signed = await buildSignedHeartbeat(
            {
                engineId: deps.identity.engineId,
                seq,
                version: deps.version,
                startedAtMs: deps.startedAtMs,
                system: await deps.system.sample(),
                counts: deps.engine.counts(),
                update: deps.engine.updateState(),
                setup: deps.engine.setup(),
                ownerHandoff: deps.ownerHandoff?.() === true ? 'ready' : null,
                ...(teams === null
                    ? {}
                    : {
                          teams: {
                              accessRequests: teams.pendingRequests(),
                              acks,
                              ...(attention === null ? {} : { attention }),
                          },
                      }),
            },
            { clock, signer, signal },
        );
        // Recorded before the answer: once the request leaves, the dashboard may have the body whatever it answers.
        setStatus({
            lastHeartbeat: Object.freeze({ sentAt: signed.ts, body: signed.body, signature: signed.signature }),
        });
        const result = await deps.api.heartbeat(deps.identity.engineId, signed.rawBody, signed.signature, signal);
        switch (result.kind) {
            case 'accepted':
                setStatus({ clockSkew: null, lastAnswer: { kind: 'accepted', status: result.status } });
                if (teams !== null) {
                    teams.acked(acks.map(({ id }) => id));
                    await teams.applyRevocations(result.revocations);
                }
                return;
            case 'refused':
                logger.warn('heartbeat.refused', { status: result.status });
                setStatus({ lastAnswer: { kind: 'refused', status: result.status } });
                recordSkew(result.problem);
                if (result.problem?.code === ENGINE_SUSPENDED_CODE) suspended(result.problem.reason ?? 'suspended');
                return;
            case 'unavailable':
                logger.warn('heartbeat.unavailable', {});
                setStatus({ lastAnswer: { kind: 'unavailable', status: null } });
                return;
        }
    }

    function suspended(reason: SuspensionReason): void {
        // Removed for good: no timer survives this beat, so not even a beat already asked for goes out.
        if (reason === 'removed') {
            removed = true;
            halt();
        }
        deps.onSuspended?.(reason);
    }

    function halt(): void {
        cancelTimer?.();
        cancelTimer = null;
        cancelSetupCheck?.();
        cancelSetupCheck = null;
        beatAfterInFlight = false;
    }

    // One beat at a time, so each takes the next `seq` only after the previous one's send settled.
    function send(): void {
        const signal = abort.signal;
        inFlight = beat(signal)
            .catch((error: unknown) => {
                if (signal.aborted) return;
                logger.error('heartbeat.failed', { problem: error instanceof Error ? error.name : 'unknown' });
            })
            .finally(() => {
                inFlight = null;
                if (beatAfterInFlight && cancelTimer !== null) {
                    beatAfterInFlight = false;
                    send();
                }
            });
    }

    function tick(): void {
        cancelTimer = clock.setTimeout(tick, intervalMs);
        if (inFlight !== null) {
            logger.warn('heartbeat.skipped', {});
            return;
        }
        send();
    }

    function beatNow(): void {
        if (cancelTimer === null) return;
        if (inFlight !== null) {
            beatAfterInFlight = true;
            return;
        }
        send();
    }

    // Setup finishes in engine time, often while nobody calls the engine, so the loop looks for it itself. The
    // handoff turns ready when the certificate arrives, and the pairing tab is waiting for exactly that beat.
    function checkSetup(): void {
        cancelSetupCheck = clock.setTimeout(checkSetup, SETUP_CHECK_MS);
        const setup = deps.engine.setup();
        const handoff = deps.ownerHandoff?.() === true;
        if ((lastSetup === 'pending' && setup === 'done') || (handoff && !lastHandoff)) beatNow();
        lastSetup = setup;
        lastHandoff = handoff;
    }

    return {
        start() {
            if (cancelTimer !== null || removed) return;
            tick();
            cancelSetupCheck = clock.setTimeout(checkSetup, SETUP_CHECK_MS);
        },
        beatNow,
        async stop() {
            halt();
            abort.abort();
            await inFlight;
            abort = new AbortController();
        },
        status: () => status,
    };
}
