import { Findings } from '../../../src/index';
import type { RegisteredEngine } from '../../fakes/dashboard';
import {
    FAKE_DASHBOARD_HOSTNAME,
    startRegisteredEngine,
    suspendedAnswer,
    waitWhileRunning,
} from '../../fakes/dashboard';
import type { PlatformCheck, PlatformCheckContext, PlatformExpectations } from '../../harness/platform';
import type { TunnelRelay } from '../../tunnel/tunnel-relay';
import { startTunnelRelay, tunnelEngineOf } from '../../tunnel/tunnel-relay';
import { cadenceBounds } from '../heartbeat/timing';
import { outputSince, quietly } from '../support';

export const SUITE = 'removal';

/**
 * How long a check watches for a heartbeat or a tunnel that must not come: two full intervals with their slack, so an
 * engine that only skipped one beat still shows.
 */
export function removedWindowMs(expectations: PlatformExpectations): number {
    return Math.max(expectations.quietWindowMs, 2 * cadenceBounds(expectations).latest);
}

/** Start, a beat until the removal, the window, and a restart with its own window. */
export function removalTimeoutMs(expectations: PlatformExpectations): number {
    return expectations.startTimeoutMs * 3 + cadenceBounds(expectations).latest * 2 + removedWindowMs(expectations) * 2;
}

export interface RemovableEngine {
    readonly registered: RegisteredEngine;
    /** From now on the dashboard answers every heartbeat with 403 `engine-suspended` and `reason: removed`. */
    remove(): void;
    /** The engine's output before the removal answer, as an offset into its logs. */
    readonly outputOffset: () => number;
    /** Resolves with when the first heartbeat answered `reason: removed` arrived. */
    removedAnswer(): Promise<number>;
}

/** A registered engine whose dashboard can be told to answer as for a removed project (ADR 0028). */
export async function startRemovableEngine(ctx: PlatformCheckContext, relay?: TunnelRelay): Promise<RemovableEngine> {
    let removed = false;
    let offset = 0;
    const registered = await startRegisteredEngine(ctx, {
        ...(relay === undefined ? {} : { env: relay.env }),
        dashboard: { onHeartbeat: () => (removed ? suspendedAnswer('removed') : undefined) },
    });
    return {
        registered,
        remove() {
            offset = registered.engine.logs().length;
            removed = true;
        },
        outputOffset: () => offset,
        async removedAnswer() {
            const beat = await waitWhileRunning(
                ctx,
                registered.engine,
                registered.dashboard,
                'send a heartbeat the dashboard answers as removed',
                () => registered.dashboard.heartbeats.find((received) => received.answer.status === 403),
                cadenceBounds(ctx.expectations).latest + ctx.expectations.startTimeoutMs,
            );
            return beat.at;
        },
    };
}

function seconds(ms: number): string {
    return `${(ms / 1000).toFixed(0)} s`;
}

/** Tunnel upgrades the relay saw so far, over every relay hostname. */
function upgrades(relay: TunnelRelay): number {
    return relay.relay.relayIds.reduce((sum, relayId) => sum + relay.relay.counters(relayId).upgrades, 0);
}

function openTunnels(relay: TunnelRelay): number {
    return relay.runtime.relayIds.reduce((sum, relayId) => sum + relay.runtime.openTunnels(relayId).length, 0);
}

interface WithRelay {
    readonly relay: TunnelRelay;
    readonly engine: RemovableEngine;
    /** Whether a tunnel was ready before the removal; an engine that opens none is the tunnel suite's business. */
    readonly ready: boolean;
}

async function withRelay(ctx: PlatformCheckContext): Promise<WithRelay> {
    const relay = await startTunnelRelay(ctx, { relays: 1 });
    const engine = await startRemovableEngine(ctx, relay);
    relay.runtime.attach(tunnelEngineOf(ctx, engine.registered));
    const ready = await relay.runtime.waitReady(null, relay.runtime.timing.reconnectMs, ctx.signal);
    return { relay, engine, ready: ready !== null };
}

export const heartbeatStops: PlatformCheck = {
    id: 'removal.heartbeat.stops',
    suite: SUITE,
    title: 'After a heartbeat answered 403 engine-suspended with reason removed, the engine sends no further heartbeat',
    timeoutMs: removalTimeoutMs,
    async run(ctx) {
        const engine = await startRemovableEngine(ctx);
        engine.remove();
        const removedAt = await engine.removedAnswer();
        const window = removedWindowMs(ctx.expectations);
        await quietly(window, ctx.signal);
        const later = engine.registered.dashboard.heartbeats.filter((beat) => beat.at > removedAt).length;
        if (later === 0) return { kind: 'pass' };
        return {
            kind: 'fail',
            detail: `the engine sent ${String(later)} heartbeats within ${seconds(window)} of being told it was removed; it must stop until it is linked again`,
        };
    },
};

export const tunnelStops: PlatformCheck = {
    id: 'removal.tunnel.stops',
    suite: SUITE,
    title: 'After the removal answer, the engine closes its tunnels and dials no relay again',
    timeoutMs: removalTimeoutMs,
    async run(ctx) {
        const { relay, engine, ready } = await withRelay(ctx);
        if (!ready) return { kind: 'skip', reason: 'no-tunnel: the engine opened no tunnel to the harness relay' };
        engine.remove();
        await engine.removedAnswer();
        const window = removedWindowMs(ctx.expectations);
        const deadline = Date.now() + window;
        while (openTunnels(relay) > 0 && Date.now() < deadline) await quietly(100, ctx.signal);
        const findings = new Findings();
        if (openTunnels(relay) > 0) {
            findings.add(`a tunnel was still open ${seconds(window)} after the removal answer`);
        }
        const dialled = upgrades(relay);
        await quietly(window, ctx.signal);
        const redials = upgrades(relay) - dialled;
        if (redials > 0) {
            findings.add(`the engine dialled the relay ${String(redials)} times after it closed its tunnels`);
        }
        return findings.outcome();
    },
};

export const restartStaysRemoved: PlatformCheck = {
    id: 'removal.restart.stays-removed',
    suite: SUITE,
    title: 'Restarted with the same environment, a removed engine registers, beats and dials nothing',
    timeoutMs: removalTimeoutMs,
    async run(ctx) {
        const { relay, engine } = await withRelay(ctx);
        const { dashboard } = engine.registered;
        engine.remove();
        await engine.removedAnswer();
        await engine.registered.engine.restart();
        const restartedAt = engine.registered.engine.startedAt ?? Date.now();
        const registrations = dashboard.registrations.length;
        const dialled = upgrades(relay);
        // The window starts once the engine had the time to start, so a late first beat still shows.
        await quietly(ctx.expectations.startTimeoutMs / 2 + removedWindowMs(ctx.expectations), ctx.signal);
        const findings = new Findings();
        const beats = dashboard.heartbeats.filter((beat) => beat.at >= restartedAt).length;
        if (beats > 0) findings.add(`after the restart the engine sent ${String(beats)} heartbeats`);
        const registered = dashboard.registrations.length - registrations;
        if (registered > 0)
            findings.add(`after the restart the engine sent ${String(registered)} registration requests`);
        const redials = upgrades(relay) - dialled;
        if (redials > 0) findings.add(`after the restart the engine dialled the relay ${String(redials)} times`);
        return findings.outcome();
    },
};

export const messageShown: PlatformCheck = {
    id: 'removal.message.shown',
    suite: SUITE,
    title: "After the removal answer, the engine's output says it was removed and names the dashboard",
    timeoutMs: (expectations) =>
        expectations.startTimeoutMs * 2 + cadenceBounds(expectations).latest * 2 + expectations.quietWindowMs,
    async run(ctx) {
        const engine = await startRemovableEngine(ctx);
        engine.remove();
        await engine.removedAnswer();
        const says = (): boolean => {
            const output = outputSince(engine.registered.engine, engine.outputOffset());
            return /removed/i.test(output) && output.includes(FAKE_DASHBOARD_HOSTNAME);
        };
        const deadline = Date.now() + ctx.expectations.quietWindowMs;
        while (!says() && Date.now() < deadline) await quietly(100, ctx.signal);
        if (says()) return { kind: 'pass' };
        return {
            kind: 'fail',
            detail: `within ${seconds(ctx.expectations.quietWindowMs)} of the removal answer the engine's output did not say "removed" with the dashboard's host (${FAKE_DASHBOARD_HOSTNAME}), so its operator cannot tell why it stopped`,
        };
    },
};
