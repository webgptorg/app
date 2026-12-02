import type { LinkCode } from '@ptbk/protocol';
import { EngineVersion, Heartbeat, Hostname, RelayId, heartbeatPath } from '@ptbk/protocol';
import { ENGINE_API_ROUTES, MemberId, OWNER_PERMISSIONS, OnboardingState, SessionId } from '@ptbk/engine-api';
import type { OnboardingAnswer } from '@ptbk/engine-api';
import { CHECK_MS, CREATE_MS } from '@ptbk/engine-api/in-memory';
import { afterEach, describe, expect, it } from 'vitest';

import { createFetchDashboardApi } from '../src/adapters/fetch-dashboard-api';
import { createMemoryIdentityStore } from '../src/adapters/memory-identity-store';
import { createMemoryRegistrationStore } from '../src/testing/memory-registration-store';
import { createMemorySeqStore } from '../src/testing/memory-seq-store';
import type { MockEngineConfig } from '../src/app/config';
import { RegistrationFailedError } from '../src/app/establish-registration';
import type { DashboardDeps, MockEngine } from '../src/app/start-mock-engine';
import { startMockEngine } from '../src/app/start-mock-engine';
import { SETUP_CHECK_MS } from '../src/domain/heartbeat/heartbeat-loop';
import { registerEngine } from '../src/domain/registration/register';
import { unlinkEngine } from '../src/domain/registration/unlink';
import { EXIT_CODE } from '../src/app/exit-codes';
import { oneTimeSecret } from '../src/domain/secret';
import type { IdentityStore } from '../src/domain/identity/engine-identity';
import type { RelayTarget } from '../src/domain/tunnel/relay-target';
import type { FakeDashboard } from '../src/testing/fake-dashboard';
import { createFakeDashboard } from '../src/testing/fake-dashboard';
import type { FakeClock } from '../src/testing/fake-clock';
import { createFakeClock } from '../src/testing/fake-clock';
import type { FakeConnection, FakeDialer } from '../src/testing/fake-dialer';
import { createFakeDialer, flush, until } from '../src/testing/fake-dialer';
import type { MemoryLogger } from '../src/testing/memory-logger';
import { createMemoryLogger } from '../src/testing/memory-logger';
import { DEFAULT_MOCK_SETTINGS } from '../src/testing/mock-settings';
import { completeHandshake } from '../src/testing/relay-handshake';
import { createSeededRandom } from '../src/testing/seeded-random';

const ENGINE_DOMAIN = Hostname.parse('engines.ptbk.test');
const DASHBOARD_URL = 'https://app.ptbk.test';
const DASHBOARD_RELAYS = [Hostname.parse('relay-x.ptbk.test'), Hostname.parse('relay-y.ptbk.test')];
const START_MS = Date.parse('2026-10-20T10:00:00Z');

function relay(name: string): RelayTarget {
    return { url: `wss://${name}:8443/v1/tunnel`, relayId: RelayId.parse(name), port: 8443 };
}

const BASE: MockEngineConfig = {
    mode: 'tunnel',
    dataDir: '/unused',
    relays: [relay('relay-dev.ptbk.test')],
    engineDomain: ENGINE_DOMAIN,
    engineVersion: EngineVersion.parse('0.1.0'),
    proxy: null,
    extraCaFile: null,
    devCaFiles: null,
    devCaDomains: [],
    certificateSource: { kind: 'dev-ca' },
    logLevel: 'info',
    ...DEFAULT_MOCK_SETTINGS,
};

function linked(
    linkCode: LinkCode | null,
    patch: Partial<NonNullable<MockEngineConfig['dashboard']>> = {},
): MockEngineConfig {
    return {
        ...BASE,
        relays: [],
        dashboard: {
            url: DASHBOARD_URL,
            linkCode: linkCode === null ? null : oneTimeSecret(linkCode),
            heartbeatIntervalS: 60,
            ...patch,
        },
    };
}

interface World {
    readonly clock: FakeClock;
    readonly logger: MemoryLogger;
    readonly dashboard: FakeDashboard;
    readonly identityStore: IdentityStore;
    readonly deps: DashboardDeps;
}

function world(clockOffsetMs = 0): World {
    const clock = createFakeClock(START_MS);
    const dashboard = createFakeDashboard({
        clock,
        engineDomain: ENGINE_DOMAIN,
        relays: DASHBOARD_RELAYS,
        clockOffsetMs,
        origin: DASHBOARD_URL,
    });
    return {
        clock,
        logger: createMemoryLogger(),
        dashboard,
        identityStore: createMemoryIdentityStore(),
        deps: {
            // Over HTTP semantics, so the adapter's tolerant reading and status mapping take part too.
            api: createFetchDashboardApi({ baseUrl: DASHBOARD_URL, fetch: dashboard.fetch, clock }),
            registrations: createMemoryRegistrationStore(),
            seqs: createMemorySeqStore(clock),
            systemStats: {
                sample: () => Promise.resolve({ diskPct: 44, ramPct: 46, cpuLoad: 'low' as const }),
            },
        },
    };
}

const engines: MockEngine[] = [];
const tunnels = new Map<MockEngine, FakeConnection[]>();

/** Closes the engine, answering its going-away close on every tunnel as a relay would. */
async function stop(engine: MockEngine): Promise<void> {
    engines.splice(engines.indexOf(engine), 1);
    const closing = engine.close();
    for (const connection of tunnels.get(engine) ?? []) {
        await until(() => connection.closeCodes.length > 0);
        connection.relayClose(1001);
    }
    tunnels.delete(engine);
    await closing;
}

afterEach(async () => {
    for (const engine of [...engines]) await stop(engine);
});

/** Starts the engine and, unless told not to, lets the first relay take its tunnel, which sends the first beat. */
async function start(
    w: World,
    config: MockEngineConfig,
    dialer: FakeDialer = createFakeDialer(),
    options: { readonly tunnel: boolean } = { tunnel: true },
) {
    const engine = await startMockEngine(config, {
        logger: w.logger,
        clock: w.clock,
        random: createSeededRandom(1),
        identityStore: w.identityStore,
        dialer,
        dashboard: w.deps,
    });
    engines.push(engine);
    if (options.tunnel && dialer.dials.length > 0) await tunnel(engine, dialer, 0);
    return { engine, dialer };
}

async function tunnel(engine: MockEngine, dialer: FakeDialer, index: number): Promise<void> {
    const { connection } = await completeHandshake(dialer.dials[index], [engine.hostname]);
    tunnels.set(engine, [...(tunnels.get(engine) ?? []), connection]);
    await until(() => engine.links[index]?.state().kind === 'ready');
}

async function beats(w: World, count: number): Promise<void> {
    await until(() => w.dashboard.heartbeats.length >= count);
    await flush(3);
}

function asOwner(engine: MockEngine) {
    const owner = engine.runtime
        .controller()
        .inspect()
        .members.find(({ role }) => role === 'owner');
    if (owner === undefined) throw new Error('no owner');
    return engine.runtime.core().transport({
        memberId: MemberId.parse(owner.id),
        sessionId: SessionId.parse('session-test'),
        client: { ip: '127.0.0.1', userAgent: 'test' },
        permissions: new Set(OWNER_PERMISSIONS),
        stepUpFresh: true,
    });
}

async function read(engine: MockEngine, id: 'getSecurityOverview' | 'getEngine') {
    const result = await asOwner(engine)(ENGINE_API_ROUTES[id], {}, AbortSignal.timeout(5_000));
    if (result.kind !== 'ok') throw new Error(result.problem.code);
    return result.data as never;
}

/** Answers the current setup prompt as the owner would in the browser. */
async function answerSetup(engine: MockEngine, answer: OnboardingAnswer): Promise<void> {
    const signal = AbortSignal.timeout(5_000);
    const current = await asOwner(engine)(ENGINE_API_ROUTES.getOnboarding, {}, signal);
    if (current.kind !== 'ok') throw new Error(current.problem.code);
    const promptId = OnboardingState.parse(current.data).prompt?.id;
    if (promptId === undefined) throw new Error('no setup prompt');
    const body = { promptId, action: 'answer', answer };
    const answered = await asOwner(engine)(ENGINE_API_ROUTES.answerOnboarding, { body }, signal);
    if (answered.kind !== 'ok') throw new Error(answered.problem.code);
}

const decoder = new TextDecoder();

describe('registration and heartbeat at startup', () => {
    it('registers with the link code, dials the relays it got back and sends the first beat at once', async () => {
        const w = world();
        const code = w.dashboard.issueLinkCode('org-a');
        const { engine, dialer } = await start(w, linked(code));
        expect(engine.registration).toMatchObject({ engineId: engine.identity.engineId, relays: DASHBOARD_RELAYS });
        expect(dialer.dials.map((dial) => dial.target.url)).toEqual([
            'wss://relay-x.ptbk.test/v1/tunnel',
            'wss://relay-y.ptbk.test/v1/tunnel',
        ]);
        const info: { dashboardUrl: string } = await read(engine, 'getEngine');
        expect(info.dashboardUrl).toBe(DASHBOARD_URL);
        await beats(w, 1);
        const first = w.dashboard.heartbeats[0];
        expect(first?.verification.kind).toBe('accepted');
        const body = decoder.decode(first?.rawBody);
        expect(Heartbeat.parse(JSON.parse(body))).toMatchObject({ diskPct: 40, ramPct: 50, cpuLoad: 'low' });
        const security: { lastHeartbeat: { sentAt: string; body: string; signature: string } } = await read(
            engine,
            'getSecurityOverview',
        );
        expect(security.lastHeartbeat).toEqual({ sentAt: '2026-10-20T10:00:00Z', body, signature: first?.signature });
        await engine.runtime.reset({ seed: 3, scenario: 'empty' });
        const afterReset: { lastHeartbeat: { body: string } } = await read(engine, 'getSecurityOverview');
        expect(afterReset.lastHeartbeat.body).toBe(body);
        expect(w.logger.text()).not.toContain(code);
        expect(w.logger.text()).not.toContain(first?.signature ?? 'signature');
    });

    it('starts again from the stored registration without a network call, and seq keeps increasing', async () => {
        const w = world();
        const first = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        await beats(w, 1);
        await stop(first.engine);
        const second = await start(w, linked(null));
        expect(second.engine.registration?.engineId).toBe(first.engine.identity.engineId);
        expect(w.dashboard.registerRequests).toHaveLength(1);
        await beats(w, 2);
        w.clock.advance(60_000);
        await beats(w, 3);
        expect(w.dashboard.heartbeats.map((beat) => beat.verification.kind)).toEqual([
            'accepted',
            'accepted',
            'accepted',
        ]);
    });

    it('dials PTBK_RELAYS instead of the registration relays when it is set', async () => {
        const w = world();
        const { dialer } = await start(w, { ...linked(w.dashboard.issueLinkCode('org-a')), relays: BASE.relays });
        expect(dialer.dials.map((dial) => dial.target.url)).toEqual(['wss://relay-dev.ptbk.test:8443/v1/tunnel']);
    });

    it('waits unlinked without a link code, then goes online when connect stores a registration', async () => {
        const w = world();
        const { engine, dialer } = await start(w, linked(null));
        expect(engine.registration).toBeNull();
        expect(dialer.dials).toEqual([]);
        expect(engine.operator.status()).toMatchObject({ mode: 'local', dashboardUrl: null, relays: [] });
        const info: { mode: string } = await read(engine, 'getEngine');
        expect(info.mode).toBe('local');
        expect(w.logger.entries.map(({ event }) => event)).toContain('engine.not-linked');
        expect(await engine.operator.link({ callerShowsSetupLink: false })).toEqual({ outcome: 'not-registered' });
        // What `connect` does in its own process: register into the same data directory.
        await registerEngine({
            store: w.deps.registrations,
            identity: engine.identity,
            dashboardUrl: DASHBOARD_URL,
            engineDomain: ENGINE_DOMAIN,
            api: w.deps.api,
            engineVersion: BASE.engineVersion,
            linkCode: w.dashboard.issueLinkCode('org-a'),
            logger: w.logger,
            signal: AbortSignal.timeout(5_000),
        });
        const [first, second] = await Promise.all([
            engine.operator.link({ callerShowsSetupLink: false }),
            engine.operator.link({ callerShowsSetupLink: false }),
        ]);
        expect(first).toEqual({ outcome: 'linked', relays: 2 });
        expect(second).toEqual(first);
        expect(await engine.operator.link({ callerShowsSetupLink: false })).toEqual({ outcome: 'already-linked' });
        expect(dialer.dials.map((dial) => dial.target.url)).toEqual([
            'wss://relay-x.ptbk.test/v1/tunnel',
            'wss://relay-y.ptbk.test/v1/tunnel',
        ]);
        const linkedInfo: { mode: string; dashboardUrl: string } = await read(engine, 'getEngine');
        expect(linkedInfo).toMatchObject({ mode: 'tunnel', dashboardUrl: DASHBOARD_URL });
        await tunnel(engine, dialer, 1);
        await beats(w, 1);
    });

    it('counts members who can sign in, 0 in the next beat after owner --reset, and waits for the address before a link', async () => {
        const w = world();
        const { engine } = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        await beats(w, 1);
        const members = (index: number): number =>
            Heartbeat.parse(JSON.parse(decoder.decode(w.dashboard.heartbeats[index]?.rawBody))).members;
        expect(members(0)).toBeGreaterThan(0);
        expect(engine.operator.status().ownerSetUp).toBe(true);
        expect(await engine.operator.setupLink()).toEqual({
            outcome: 'not-ready',
            missing: ['certificate', 'setup-page'],
        });
        const reset = await engine.operator.resetOwner();
        expect(reset.passkeys).toBeGreaterThan(0);
        w.clock.advance(60_000);
        await beats(w, 2);
        expect(members(1)).toBe(0);
        expect(engine.operator.status().ownerSetUp).toBe(false);
        expect(engine.runtime.controller().inspect().counts.agents).toBeGreaterThan(0);
        expect(w.logger.entries.map(({ event }) => event)).toContain('owner.reset');
    });

    it('reports setup pending in every beat until the owner finishes it, then beats with done at once', async () => {
        const w = world();
        const { engine } = await start(w, { ...linked(w.dashboard.issueLinkCode('org-a')), onboarding: 'no-project' });
        await beats(w, 1);
        const setupOf = (index: number) =>
            Heartbeat.parse(JSON.parse(decoder.decode(w.dashboard.heartbeats[index]?.rawBody))).setup;
        expect(setupOf(0)).toBe('pending');
        w.clock.advance(60_000);
        await beats(w, 2);
        expect(setupOf(1)).toBe('pending');

        await answerSetup(engine, { kind: 'text', text: 'Books for my bakery', fileIds: [] });
        await answerSetup(engine, { kind: 'choice', choiceIds: ['claude'] });
        await answerSetup(engine, { kind: 'harness-login', returnCode: 'a1B2c3D4e5' });
        engine.runtime.clock.advance(CHECK_MS);
        await answerSetup(engine, { kind: 'text', text: 'Bakery', fileIds: [] });
        await answerSetup(engine, { kind: 'text', text: 'bakery', fileIds: [] });
        await answerSetup(engine, { kind: 'confirm', confirmed: true });
        engine.runtime.clock.advance(CREATE_MS);
        expect(engine.runtime.controller().onboarding().status).toBe('completed');

        // Well before the next interval: the loop notices the finished setup by itself.
        w.clock.advance(SETUP_CHECK_MS);
        await beats(w, 3);
        expect(setupOf(2)).toBe('done');
        w.clock.advance(SETUP_CHECK_MS * 5);
        await flush(3);
        expect(w.dashboard.heartbeats).toHaveLength(3);
    });

    it('sends the first beat after one interval when no relay takes the tunnel', async () => {
        const w = world();
        await start(w, linked(w.dashboard.issueLinkCode('org-a')), createFakeDialer(), { tunnel: false });
        await flush(5);
        expect(w.dashboard.heartbeats).toHaveLength(0);
        w.clock.advance(60_000);
        await beats(w, 1);
    });

    it('refuses to start when the dashboard rejects the code, without logging it', async () => {
        const other = world();
        const code = other.dashboard.issueLinkCode('org-a');
        other.dashboard.overrideRegister(() => ({
            status: 401,
            body: { type: 'about:blank', title: 'x', status: 401, code: 'invalid-link-code' },
        }));
        await expect(start(other, linked(code))).rejects.toThrow(RegistrationFailedError);
        expect(other.logger.text()).not.toContain(code);
    });

    it('keeps the tunnels up while the dashboard is unreachable, and the next beat uses the next seq', async () => {
        const w = world();
        const { engine } = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        await beats(w, 1);
        w.dashboard.unreachable = true;
        w.clock.advance(60_000);
        await until(() => w.logger.entries.some((entry) => entry.event === 'heartbeat.unavailable'));
        w.dashboard.unreachable = false;
        w.clock.advance(60_000);
        await beats(w, 2);
        const [one, two] = w.dashboard.heartbeats.map((beat) =>
            beat.verification.kind === 'accepted' ? beat.verification.heartbeat.seq : -1,
        );
        expect(two).toBeGreaterThan((one ?? 0) + 1);
        expect(engine.links[0]?.state().kind).toBe('ready');
    });

    it('shows the clock skew from a stale-timestamp answer on the control listener and in the security panel', async () => {
        const w = world(300_000);
        const { engine } = await start(w, {
            ...linked(w.dashboard.issueLinkCode('org-a')),
            control: { host: '127.0.0.1', port: 0 },
        });
        await until(() => engine.heartbeat?.status().clockSkew !== null);
        const response = await fetch(`http://127.0.0.1:${String(engine.control?.port)}/__mock/heartbeat`);
        const status = (await response.json()) as { clockSkew: { seconds: number }; lastHeartbeat: { body: string } };
        expect(status.clockSkew.seconds).toBe(-300);
        expect(status.lastHeartbeat.body).toBe(decoder.decode(w.dashboard.heartbeats[0]?.rawBody));
        const security: { clockSkew: { seconds: number } } = await read(engine, 'getSecurityOverview');
        expect(security.clockSkew.seconds).toBe(-300);
        expect(w.logger.entries).toContainEqual({
            level: 'warn',
            event: 'heartbeat.clock-skew',
            fields: { seconds: -300 },
        });
    });

    it('reports fixed figures per scenario with MOCK_STATS=scenario', async () => {
        const w = world();
        const { engine } = await start(w, { ...linked(w.dashboard.issueLinkCode('org-a')), stats: 'scenario' });
        await beats(w, 1);
        const sent = Heartbeat.parse(JSON.parse(decoder.decode(w.dashboard.heartbeats[0]?.rawBody)));
        expect(sent).toMatchObject({ diskPct: 40, ramPct: 50, cpuLoad: 'medium', update: 'none', members: 5 });
        expect(sent.engineId).toBe(engine.identity.engineId);
        expect(heartbeatPath(sent.engineId)).toBe(`/v1/engines/${engine.identity.engineId}/heartbeat`);
    });

    it('sends nothing to a dashboard in the M1 dev mode', async () => {
        const w = world();
        const { engine, dialer } = await start(w, BASE);
        expect(engine.registration).toBeNull();
        expect(engine.heartbeat).toBeNull();
        expect(dialer.dials.map((dial) => dial.target.relayId)).toEqual(['relay-dev.ptbk.test']);
        w.clock.advance(120_000);
        await flush(3);
        expect(w.dashboard.heartbeats).toHaveLength(0);
        expect(w.dashboard.registerRequests).toHaveLength(0);
    });
});

describe('removal (ADR 0028)', () => {
    /** Answers the engine's going-away close on its tunnels, as the relay would. */
    async function closedTunnels(engine: MockEngine): Promise<void> {
        for (const connection of tunnels.get(engine) ?? []) {
            await until(() => connection.closeCodes.length > 0);
            connection.relayClose(1001);
        }
        tunnels.delete(engine);
    }

    const refusals = (w: World): number =>
        w.logger.entries.filter((entry) => entry.event === 'heartbeat.refused').length;

    it('stops its heartbeats and closes its tunnels for good after reason removed, and says why', async () => {
        const w = world();
        const { engine, dialer } = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        await beats(w, 1);
        w.dashboard.remove(engine.identity.engineId);
        w.clock.advance(60_000);
        await until(() => engine.removal !== null);
        await closedTunnels(engine);
        const removal = {
            engineId: engine.identity.engineId,
            dashboardUrl: DASHBOARD_URL,
            removedAt: '2026-10-20T10:01:00Z',
        };
        expect(engine.removal).toEqual(removal);
        await flush(5);
        expect(await w.deps.registrations.loadRemoval()).toEqual(removal);
        expect(engine.links).toEqual([]);
        expect(engine.operator.status()).toMatchObject({
            mode: 'local',
            relays: [],
            dashboardUrl: DASHBOARD_URL,
            removed: { dashboardUrl: DASHBOARD_URL, at: '2026-10-20T10:01:00Z' },
        });
        expect(w.logger.entries).toContainEqual({
            level: 'warn',
            event: 'engine.removed',
            fields: { dashboard: 'app.ptbk.test', removedAt: '2026-10-20T10:01:00Z' },
        });
        const info: { mode: string } = await read(engine, 'getEngine');
        expect(info.mode).toBe('local');
        const dials = dialer.dials.length;
        engine.heartbeat?.beatNow();
        w.clock.advance(600_000);
        await flush(10);
        expect(dialer.dials).toHaveLength(dials);
        expect(refusals(w)).toBe(1);
        expect(await engine.operator.link({ callerShowsSetupLink: false })).toEqual({ outcome: 'removed' });
    });

    it('stays removed across a restart: no registration, no relay, no heartbeat, whatever link code it holds', async () => {
        const w = world();
        const first = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        await beats(w, 1);
        w.dashboard.remove(first.engine.identity.engineId);
        w.clock.advance(60_000);
        await until(() => first.engine.removal !== null);
        await closedTunnels(first.engine);
        await flush(5);
        await stop(first.engine);
        const second = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        expect(second.engine.removal?.engineId).toBe(first.engine.identity.engineId);
        expect(second.engine.registration).toBeNull();
        expect(second.dialer.dials).toEqual([]);
        w.clock.advance(600_000);
        await flush(10);
        expect(w.dashboard.registerRequests).toHaveLength(1);
        expect(refusals(w)).toBe(1);
        expect(second.engine.operator.status().removed).not.toBeNull();
    });

    it('records a removal that a refused registration names, and then starts removed', async () => {
        const w = world();
        const first = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        await beats(w, 1);
        await stop(first.engine);
        w.dashboard.remove(first.engine.identity.engineId);
        (w.deps.registrations as ReturnType<typeof createMemoryRegistrationStore>).clear();
        const refused = await start(w, linked(w.dashboard.issueLinkCode('org-a'))).catch((error: unknown) => error);
        expect(refused).toBeInstanceOf(RegistrationFailedError);
        expect((refused as RegistrationFailedError).exitCode).toBe(EXIT_CODE.identityRefused);
        expect((refused as RegistrationFailedError).sentence).toContain('was removed');
        expect((await w.deps.registrations.loadRemoval())?.engineId).toBe(first.engine.identity.engineId);
        const again = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        expect(again.engine.removal).not.toBeNull();
        expect(w.dashboard.registerRequests).toHaveLength(2);
    });

    it('keeps beating on its interval after reason suspended, and says to contact support once', async () => {
        const w = world();
        const { engine } = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        await beats(w, 1);
        w.dashboard.suspend(engine.identity.engineId);
        w.clock.advance(60_000);
        await until(() => refusals(w) === 1);
        w.clock.advance(60_000);
        await until(() => refusals(w) === 2);
        expect(engine.removal).toBeNull();
        expect(engine.operator.status().suspended).toBe(true);
        expect(engine.links[0]?.state().kind).toBe('ready');
        expect(w.logger.entries.filter((entry) => entry.event === 'engine.suspended')).toHaveLength(1);
    });

    it('stops connecting when unlink stored a removal and tells the running engine', async () => {
        const w = world();
        const { engine } = await start(w, linked(w.dashboard.issueLinkCode('org-a')));
        await beats(w, 1);
        expect(await engine.operator.removal()).toEqual({ removed: false });
        // What `unlink` does in its own process, against the same data directory.
        const outcome = await unlinkEngine({
            store: w.deps.registrations,
            identity: engine.identity,
            engineDomain: ENGINE_DOMAIN,
            api: () => w.deps.api,
            clock: w.clock,
            random: createSeededRandom(5),
            logger: w.logger,
            signal: AbortSignal.timeout(5_000),
        });
        expect(outcome.kind).toBe('removed');
        const answer = engine.operator.removal();
        await closedTunnels(engine);
        expect(await answer).toEqual({ removed: true });
        expect(engine.links).toEqual([]);
        w.clock.advance(600_000);
        await flush(10);
        expect(w.dashboard.heartbeats).toHaveLength(1);
        expect(w.dashboard.unlinks.map((unlink) => unlink.status)).toEqual([200]);
    });
});
