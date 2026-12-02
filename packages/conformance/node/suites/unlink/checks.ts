import type { UnlinkVerification } from '@ptbk/protocol';
import { UNLINK_MAX_SKEW_MS, UNLINK_REQUEST_MAX_BYTES } from '@ptbk/protocol';

import { Findings } from '../../../src/index';
import type { DashboardAnswer, ReceivedUnlink, RegisteredEngine } from '../../fakes/dashboard';
import { problemAnswer, startRegisteredEngine } from '../../fakes/dashboard';
import type { PlatformCheck, PlatformCheckContext, PlatformExpectations } from '../../harness/platform';
import type { OperatorCommandRun } from '../../harness/operator-command';
import { OPERATOR_COMMAND_TIMEOUT_MS } from '../../harness/operator-command';
import { startTunnelRelay, tunnelEngineOf } from '../../tunnel/tunnel-relay';
import { cadenceBounds } from '../heartbeat/timing';
import { removedWindowMs } from '../removal/checks';
import { attemptWait, quietly, secretForms } from '../support';

export const SUITE = 'unlink';

const NO_COMMAND = { kind: 'skip', reason: 'no-unlink-command: give --engine-unlink-cmd' } as const;

/** A beat already on its way when the unlink was accepted may still arrive this long after it. */
const IN_FLIGHT_GRACE_MS = 2000;

function unlinkTimeoutMs(expectations: PlatformExpectations): number {
    return (
        expectations.startTimeoutMs * 2 +
        cadenceBounds(expectations).latest * 2 +
        removedWindowMs(expectations) * 2 +
        OPERATOR_COMMAND_TIMEOUT_MS * 2
    );
}

interface Unlinking {
    readonly registered: RegisteredEngine;
    /** Runs the engine's unlink command and returns how it ended, with the requests it made meanwhile. */
    unlink(): Promise<{ readonly run: OperatorCommandRun; readonly requests: readonly ReceivedUnlink[] }>;
}

async function startUnlinking(
    ctx: PlatformCheckContext,
    run: (engine: RegisteredEngine['engine']) => Promise<OperatorCommandRun>,
    options: {
        readonly env?: Readonly<Record<string, string>>;
        readonly onUnlink?: (attempt: number) => DashboardAnswer | undefined;
    } = {},
): Promise<Unlinking> {
    let attempts = 0;
    const registered = await startRegisteredEngine(ctx, {
        ...(options.env === undefined ? {} : { env: options.env }),
        dashboard: { onUnlink: () => options.onUnlink?.(attempts++) },
    });
    return {
        registered,
        async unlink() {
            const before = registered.dashboard.unlinks.length;
            const result = await run(registered.engine);
            return { run: result, requests: registered.dashboard.unlinks.slice(before) };
        },
    };
}

function noRequest(run: OperatorCommandRun): string {
    return `the unlink command sent no request to unlinkPath(engineId) (it exited with ${String(run.code)}; its output ends: ${run.output.trim().slice(-400)})`;
}

const VERDICTS: Readonly<Record<Exclude<UnlinkVerification['kind'], 'accepted'> | 'unknown-engine', string>> = {
    'unknown-engine':
        "the path names no engine this dashboard registered; use unlinkPath(engineId) with the engine's own ID",
    'bad-signature-header': 'the Ptbk-Signature header is missing or not ed25519=<base64url of 64 bytes>',
    'bad-signature':
        "the signature does not verify over signingInput('ptbk-unlink-v1', the dashboard's origin, raw SHA-256 of the exact body) with the engine key",
    'invalid-body': `the body is not a strict UnlinkRequest within ${String(UNLINK_REQUEST_MAX_BYTES)} bytes`,
    'engine-mismatch': "the body's engineId is not the one in the path",
    'stale-ts': `ts is more than ${String(UNLINK_MAX_SKEW_MS / 1000)} s from the time it arrived`,
};

export const signatureVerifies: PlatformCheck = {
    id: 'unlink.signature.verifies',
    suite: SUITE,
    title: 'The unlink command sends one request to unlinkPath(engineId) that verifyUnlink accepts, and exits 0 after the 200',
    timeoutMs: unlinkTimeoutMs,
    async run(ctx) {
        if (ctx.unlink === null) return NO_COMMAND;
        const unlinking = await startUnlinking(ctx, ctx.unlink);
        const { run, requests } = await unlinking.unlink();
        const [request] = requests;
        if (request === undefined) return { kind: 'fail', detail: noRequest(run) };
        const findings = new Findings();
        const verdict = request.verification?.kind ?? 'unknown-engine';
        if (verdict !== 'accepted') findings.add(VERDICTS[verdict]);
        if (requests.length > 1) findings.add(`the command sent ${String(requests.length)} requests, not one`);
        if (request.answer.status === 200 && run.code !== 0) {
            findings.add(`after a 200 the command exited with ${String(run.code)}, not 0`);
        }
        return findings.outcome();
    },
};

export const acceptedStopsConnecting: PlatformCheck = {
    id: 'unlink.accepted.stops-connecting',
    suite: SUITE,
    title: 'Once the dashboard accepted the unlink, the running engine sends no heartbeat and closes its tunnels',
    timeoutMs: unlinkTimeoutMs,
    async run(ctx) {
        if (ctx.unlink === null) return NO_COMMAND;
        const relay = await startTunnelRelay(ctx, { relays: 1 });
        const unlinking = await startUnlinking(ctx, ctx.unlink, { env: relay.env });
        relay.runtime.attach(tunnelEngineOf(ctx, unlinking.registered));
        await relay.runtime.waitReady(null, relay.runtime.timing.reconnectMs, ctx.signal);
        const { run, requests } = await unlinking.unlink();
        const accepted = requests.find((request) => request.answer.status === 200);
        if (accepted === undefined) {
            return {
                kind: 'fail',
                detail: requests.length === 0 ? noRequest(run) : 'the dashboard accepted no unlink',
            };
        }
        const window = removedWindowMs(ctx.expectations);
        await quietly(window, ctx.signal);
        const findings = new Findings();
        const beats = unlinking.registered.dashboard.heartbeats.filter(
            (beat) => beat.at > accepted.at + IN_FLIGHT_GRACE_MS,
        ).length;
        if (beats > 0) {
            findings.add(
                `the engine sent ${String(beats)} heartbeats within ${String(window / 1000)} s of the accepted unlink`,
            );
        }
        // An engine that opened no tunnel has none open either; the tunnel suite is where that fails.
        const open = relay.runtime.relayIds.reduce((sum, id) => sum + relay.runtime.openTunnels(id).length, 0);
        if (open > 0) {
            findings.add(`${String(open)} tunnel(s) still open ${String(window / 1000)} s after the accepted unlink`);
        }
        return findings.outcome();
    },
};

export const nonceFresh: PlatformCheck = {
    id: 'unlink.nonce.fresh',
    suite: SUITE,
    title: 'A second attempt after a failed one carries a new nonce, and is accepted',
    timeoutMs: unlinkTimeoutMs,
    async run(ctx) {
        if (ctx.unlink === null) return NO_COMMAND;
        const unlinking = await startUnlinking(ctx, ctx.unlink, {
            onUnlink: (attempt) => (attempt === 0 ? problemAnswer(503, 'unavailable') : undefined),
        });
        const first = await unlinking.unlink();
        const second = await unlinking.unlink();
        const [one] = first.requests;
        const [two] = second.requests;
        if (one === undefined) return { kind: 'fail', detail: noRequest(first.run) };
        if (two === undefined) return { kind: 'fail', detail: `after a 503, ${noRequest(second.run)}` };
        const findings = new Findings();
        if (one.nonce === null || two.nonce === null) findings.add('an attempt carried no valid nonce');
        else if (one.nonce === two.nonce)
            findings.add('both attempts carried the same nonce; draw a new one for every attempt');
        if (two.answer.status !== 200) findings.add(`the second attempt was answered ${String(two.answer.status)}`);
        return findings.outcome();
    },
};

export const notFoundStaysLinked: PlatformCheck = {
    id: 'unlink.not-found.stays-linked',
    suite: SUITE,
    title: 'After a 404 the command fails, says the project must be removed in the dashboard, and the engine keeps beating',
    timeoutMs: unlinkTimeoutMs,
    async run(ctx) {
        if (ctx.unlink === null) return NO_COMMAND;
        const unlinking = await startUnlinking(ctx, ctx.unlink, { onUnlink: () => problemAnswer(404, 'not-found') });
        const { run, requests } = await unlinking.unlink();
        if (requests.length === 0) return { kind: 'fail', detail: noRequest(run) };
        const findings = new Findings();
        if (run.code === 0) findings.add('after a 404 the command exited with 0');
        if (!/dashboard/i.test(run.output)) {
            findings.add('after a 404 the command did not say that the project must be removed in the dashboard');
        }
        const answeredAt = requests[0]?.at ?? Date.now();
        const beat = await attemptWait(
            ctx,
            unlinking.registered,
            'keep beating after the 404',
            () => unlinking.registered.dashboard.heartbeats.find((received) => received.at > answeredAt),
            cadenceBounds(ctx.expectations).latest * 2,
        );
        if (!beat.ok) findings.add(beat.reason);
        return findings.outcome();
    },
};

export const secretsNeverLogged: PlatformCheck = {
    id: 'unlink.secrets.never-logged',
    suite: SUITE,
    title: "Neither the unlink's signature nor its nonce appears in the command's or the engine's output",
    timeoutMs: unlinkTimeoutMs,
    async run(ctx) {
        if (ctx.unlink === null) return NO_COMMAND;
        const unlinking = await startUnlinking(ctx, ctx.unlink);
        const { run, requests } = await unlinking.unlink();
        const [request] = requests;
        if (request === undefined) return { kind: 'fail', detail: noRequest(run) };
        const output = `${run.output}\n${unlinking.registered.engine.logs()}`;
        const findings = new Findings();
        const secrets = {
            signature: (request.signatureHeader ?? '').replace(/^ed25519=/, ''),
            nonce: request.nonce ?? '',
        };
        for (const [name, secret] of Object.entries(secrets)) {
            const forms = secretForms(Buffer.from(secret, 'base64url')).filter((form) => form.length >= 16);
            if (forms.some((form) => output.includes(form))) findings.add(`the output contains the ${name}`);
        }
        return findings.outcome();
    },
};
