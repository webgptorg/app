import type { Bytes } from '@ptbk/protocol';
import {
    EngineVersion,
    Hostname,
    SIGNING_CONTEXT,
    UnlinkRequest,
    buildUnlinkRequest,
    ed25519SignatureFromBytes,
    newUnlinkNonce,
    signHeartbeat,
    signUnlink,
    signingInput,
} from '@ptbk/protocol';
import { describe, expect, it } from 'vitest';

import { createFakeClock } from '../../testing/fake-clock';
import { createFakeDashboard } from '../../testing/fake-dashboard';
import { createMemoryLogger } from '../../testing/memory-logger';
import { createMemoryRegistrationStore } from '../../testing/memory-registration-store';
import { createSeededRandom } from '../../testing/seeded-random';
import { createTestIdentity } from '../../testing/test-identity';
import type { DashboardApi, UnlinkCall } from '../dashboard/dashboard-api';
import { isoSeconds } from '../heartbeat/build-heartbeat';
import { signerOf } from '../identity/engine-identity';
import { registerEngine } from './register';
import { removalOf, unlinkEngine } from './unlink';

const START_MS = Date.parse('2026-12-02T10:00:00Z');
const DASHBOARD_URL = 'https://app.ptbk.test';
const ENGINE_DOMAIN = Hostname.parse('engines.ptbk.test');

async function setup(options: { readonly clockOffsetMs?: number } = {}) {
    const clock = createFakeClock(START_MS);
    const logger = createMemoryLogger();
    const identity = await createTestIdentity();
    const store = createMemoryRegistrationStore();
    const dashboard = createFakeDashboard({
        clock,
        engineDomain: ENGINE_DOMAIN,
        relays: [Hostname.parse('relay-a.ptbk.test')],
        origin: DASHBOARD_URL,
        ...(options.clockOffsetMs === undefined ? {} : { clockOffsetMs: options.clockOffsetMs }),
    });
    const registered = await registerEngine({
        store,
        identity,
        dashboardUrl: DASHBOARD_URL,
        engineDomain: ENGINE_DOMAIN,
        api: dashboard.api,
        engineVersion: EngineVersion.parse('0.1.0'),
        linkCode: dashboard.issueLinkCode('org-a'),
        logger,
        signal: AbortSignal.timeout(5_000),
    });
    expect(registered.kind).toBe('registered');
    const random = createSeededRandom(3);
    const deps = (api: DashboardApi = dashboard.api) => ({
        store,
        identity,
        engineDomain: ENGINE_DOMAIN,
        api: (url: string) => {
            expect(url).toBe(DASHBOARD_URL);
            return api;
        },
        clock,
        random,
        logger,
        signal: AbortSignal.timeout(5_000),
    });
    return { clock, logger, identity, store, dashboard, deps };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** The dashboard's API with the unlink answered by `answer`. */
function answering(world: Setup, answer: () => UnlinkCall): DashboardApi {
    return { ...world.dashboard.api, unlink: () => Promise.resolve(answer()) };
}

/** Sends a body as given, with a header as given, straight to the fake dashboard's reference verifier. */
async function send(world: Setup, body: Bytes, signature: string): Promise<number> {
    const call = await world.dashboard.api.unlink(world.identity.engineId, body, signature, AbortSignal.timeout(5_000));
    return call.kind === 'removed' ? call.status : call.kind === 'problem' ? call.status : 0;
}

function freshBody(world: Setup, tsMs = START_MS): Bytes {
    return buildUnlinkRequest({
        engineId: world.identity.engineId,
        ts: isoSeconds(tsMs),
        nonce: newUnlinkNonce(createSeededRandom(tsMs)),
    });
}

describe('unlinkEngine', () => {
    it('sends a request that verifies, then stores the removal and logs neither signature nor nonce', async () => {
        const world = await setup();
        const outcome = await unlinkEngine(world.deps());
        const removal = {
            engineId: world.identity.engineId,
            dashboardUrl: DASHBOARD_URL,
            removedAt: '2026-12-02T10:00:00Z',
        };
        expect(outcome).toEqual({ kind: 'removed', removal });
        expect(await world.store.loadRemoval()).toEqual(removal);
        expect(await removalOf(world.store, world.identity)).toEqual(removal);
        const [received] = world.dashboard.unlinks;
        expect(received?.verification.kind).toBe('accepted');
        expect(received?.status).toBe(200);
        expect(world.dashboard.engine(world.identity.engineId)?.removed).toBe(true);
        const request = UnlinkRequest.parse(JSON.parse(new TextDecoder().decode(received?.rawBody)));
        expect(world.logger.text()).not.toContain(request.nonce);
        expect(world.logger.text()).not.toContain(received?.signature ?? 'signature');
    });

    it('sends nothing once it knows it was removed', async () => {
        const world = await setup();
        await unlinkEngine(world.deps());
        expect((await unlinkEngine(world.deps())).kind).toBe('already-removed');
        expect(world.dashboard.unlinks).toHaveLength(1);
    });

    it('ignores a removal recorded for another key', async () => {
        const world = await setup();
        const other = await createTestIdentity();
        await world.store.saveRemoval({
            engineId: other.engineId,
            dashboardUrl: DASHBOARD_URL,
            removedAt: isoSeconds(START_MS),
        });
        expect(await removalOf(world.store, world.identity)).toBeNull();
        expect((await unlinkEngine(world.deps())).kind).toBe('removed');
    });

    it('says not linked without a registration', async () => {
        const world = await setup();
        world.store.clear();
        expect(await unlinkEngine(world.deps())).toEqual({ kind: 'not-linked' });
        expect(world.dashboard.unlinks).toHaveLength(0);
    });

    it('draws a fresh nonce for every attempt', async () => {
        const world = await setup();
        const bodies: Bytes[] = [];
        const api: DashboardApi = {
            ...world.dashboard.api,
            unlink: (_engineId, rawBody) => {
                bodies.push(rawBody);
                return Promise.resolve({ kind: 'unavailable', status: 503 });
            },
        };
        await unlinkEngine(world.deps(api));
        await unlinkEngine(world.deps(api));
        const nonces = bodies.map((body) => UnlinkRequest.parse(JSON.parse(new TextDecoder().decode(body))).nonce);
        expect(nonces).toHaveLength(2);
        expect(nonces[0]).not.toBe(nonces[1]);
    });

    it('stores nothing unless the dashboard answered 200', async () => {
        const world = await setup();
        const problem = (status: number, code: string, serverTime: string | null = null): UnlinkCall => ({
            kind: 'problem',
            status,
            problem: { code, serverTime: serverTime as never, reason: null },
        });
        const cases: [UnlinkCall, unknown][] = [
            [problem(404, 'not-found'), { kind: 'not-found', dashboardUrl: DASHBOARD_URL }],
            [
                problem(429, 'rate-limited'),
                { kind: 'unavailable', dashboardUrl: DASHBOARD_URL, reason: 'rate-limited' },
            ],
            [problem(503, 'unavailable'), { kind: 'unavailable', dashboardUrl: DASHBOARD_URL, reason: 'error-status' }],
            [problem(401, 'bad-signature'), { kind: 'refused', status: 401, code: 'bad-signature' }],
            [problem(409, 'replayed-nonce'), { kind: 'refused', status: 409, code: 'replayed-nonce' }],
            [problem(401, 'stale-timestamp', '2026-12-02T10:05:00Z'), { kind: 'stale-timestamp', skewS: -300 }],
            [problem(401, 'stale-timestamp'), { kind: 'stale-timestamp', skewS: null }],
            [
                { kind: 'invalid-response', status: 200 },
                { kind: 'invalid-response', status: 200 },
            ],
            [
                { kind: 'unavailable', status: null },
                { kind: 'unavailable', dashboardUrl: DASHBOARD_URL, reason: 'no-answer' },
            ],
            [
                { kind: 'unavailable', status: 502 },
                { kind: 'unavailable', dashboardUrl: DASHBOARD_URL, reason: 'error-status' },
            ],
        ];
        for (const [call, expected] of cases) {
            expect(await unlinkEngine(world.deps(answering(world, () => call)))).toEqual(expected);
        }
        expect(await world.store.loadRemoval()).toBeNull();
        expect(world.logger.entries.filter((entry) => entry.event === 'unlink.refused')[0]?.fields).toEqual({
            status: 404,
            code: 'not-found',
        });
    });

    it('reports the skew from a dashboard whose clock is ahead', async () => {
        const world = await setup({ clockOffsetMs: 600_000 });
        expect(await unlinkEngine(world.deps())).toEqual({ kind: 'stale-timestamp', skewS: -600 });
        expect(world.dashboard.engine(world.identity.engineId)?.removed).toBe(false);
    });
});

describe('the fake dashboard as reference verifier', () => {
    it('accepts a valid unlink once and refuses the replayed body', async () => {
        const world = await setup();
        const body = freshBody(world);
        const signature = await signUnlink(signerOf(world.identity), DASHBOARD_URL, body);
        expect(await send(world, body, signature)).toBe(200);
        expect(await send(world, body, signature)).toBe(409);
    });

    it('accepts the same nonce again only after the dashboard forgot it', async () => {
        const world = await setup();
        const body = freshBody(world);
        const signature = await signUnlink(signerOf(world.identity), DASHBOARD_URL, body);
        expect(await send(world, body, signature)).toBe(200);
        world.clock.advance(6 * 60_000);
        // By then the timestamp is stale, which refuses it on its own.
        expect(await send(world, body, signature)).toBe(401);
    });

    it('refuses an unlink signed by another key', async () => {
        const world = await setup();
        const body = freshBody(world);
        const forged = await signUnlink(signerOf(await createTestIdentity()), DASHBOARD_URL, body);
        expect(await send(world, body, forged)).toBe(401);
        expect(world.dashboard.unlinks.at(-1)?.verification.kind).toBe('bad-signature');
    });

    it('refuses an unlink signed for another dashboard origin', async () => {
        const world = await setup();
        const body = freshBody(world);
        const elsewhere = await signUnlink(signerOf(world.identity), 'https://other-dashboard.ptbk.test', body);
        expect(await send(world, body, elsewhere)).toBe(401);
    });

    it('refuses a signature made under another context, such as a heartbeat signature over the same bytes', async () => {
        const world = await setup();
        const body = freshBody(world);
        const heartbeat = await signHeartbeat(signerOf(world.identity), body);
        expect(await send(world, body, heartbeat)).toBe(401);
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
        const register = await world.identity.sign(signingInput(SIGNING_CONTEXT.register, DASHBOARD_URL, digest));
        expect(await send(world, body, `ed25519=${ed25519SignatureFromBytes(register)}`)).toBe(401);
    });

    it('refuses a stale timestamp in either direction', async () => {
        const world = await setup();
        for (const offsetMs of [-180_000, 180_000]) {
            const body = freshBody(world, START_MS + offsetMs);
            const signature = await signUnlink(signerOf(world.identity), DASHBOARD_URL, body);
            expect(await send(world, body, signature)).toBe(401);
        }
        expect(world.dashboard.unlinks.map((unlink) => unlink.verification.kind)).toEqual(['stale-ts', 'stale-ts']);
    });

    it('answers 404 for an engine it never registered', async () => {
        const world = await setup();
        const stranger = await createTestIdentity();
        const body = buildUnlinkRequest({
            engineId: stranger.engineId,
            ts: isoSeconds(START_MS),
            nonce: newUnlinkNonce(createSeededRandom(1)),
        });
        const signature = await signUnlink(signerOf(stranger), DASHBOARD_URL, body);
        const call = await world.dashboard.api.unlink(stranger.engineId, body, signature, AbortSignal.timeout(5_000));
        expect(call).toMatchObject({ kind: 'problem', status: 404 });
    });
});
