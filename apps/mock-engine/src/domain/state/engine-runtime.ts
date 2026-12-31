import { KNOWN_CAPABILITIES, supports } from '@ptbk/engine-api';
import type { CapabilityRef, MemberId, Permission, SecurityOverview, SessionId, UiUpdateCheck } from '@ptbk/engine-api';
import { createInMemoryEngineCore } from '@ptbk/engine-api/in-memory';
import { seedNotifications } from './notification-seed';
import type {
    InMemoryEngineController,
    InMemoryEngineCore,
    OnboardingSeed,
    ReplyScript,
    Sleep,
    UiUpdater,
} from '@ptbk/engine-api/in-memory';

import { decideOwnership } from '../authorization/policy';
import { generateReply } from '../chat/reply-generator';
import type { Clock } from '../clock';
import { createEngineChecks } from '../faults/engine-checks';
import type { FaultPlan } from '../faults/fault-plan';
import type { Simulation } from '../simulation/simulation';
import { createSimulation } from '../simulation/simulation';
import type { SimulationClock, SimulationMode } from '../simulation/simulation-clock';
import { createSimulationClock } from '../simulation/simulation-clock';
import { MOCK_UPLOAD_POLICIES, withVoice } from './capabilities';
import { setUpLiveBrowser, withLiveBrowser } from './live-browser';
import type { Scenario } from './scenarios';
import { HOSTILE_AGENT_NAME, ownerOf, seedEngine } from './seed';
import { createSeededSequence, hashSeed } from './seed-random';

type RelayStatus = SecurityOverview['relays'][number]['status'];

/** What the heartbeat loop knows (M-06): the last beat exactly as sent, and the clock skew the dashboard reported. */
export interface HeartbeatInfo {
    readonly lastHeartbeat: { readonly sentAt: string; readonly body: string; readonly signature: string } | null;
    readonly clockSkew: { readonly seconds: number; readonly measuredAt: string } | null;
}

/** The security panel's `ui`: the active bundle's version, archive SHA-256 and release log index. */
export interface UiBundleInfo {
    readonly version: string;
    readonly bundleSha256: string;
    readonly releaseLogIndex: number | null;
    readonly commit?: string;
    readonly publishedAt?: string;
    readonly installedAt?: string;
}

/** The security panel's `tls`: the certificate the engine serves for its default hostname right now. */
export interface TlsCertificateInfo {
    /** SHA-256 of the leaf's DER, lowercase hex. */
    readonly certificateSha256: string;
    readonly notAfter: string;
}

export interface EngineIdentityInfo {
    readonly engineId: string;
    /** `<engineId>.<engine domain>`. */
    readonly hostname: string;
    readonly mode: 'tunnel' | 'direct' | 'local';
    readonly version: string;
}

export interface EngineRuntimeOptions {
    readonly seed: number;
    readonly scenario: Scenario;
    readonly epoch: Date;
    readonly identity: EngineIdentityInfo;
    /** The real clock: replies are paced on it, and the simulation's time is derived from it. */
    readonly clock: Clock;
    /** What `GET /engine` advertises (`MOCK_CAPABILITIES`). */
    readonly capabilities: readonly CapabilityRef[];
    /** `MOCK_SIMULATION` and `MOCK_SIMULATION_SPEED`. */
    readonly simulation: { readonly mode: SimulationMode; readonly speed: number };
    readonly faults: () => FaultPlan;
    /** Unexpected errors inside the simulation; it carries on. */
    readonly onSimulationError: (error: unknown) => void;
    /**
     * `MOCK_PASSKEYS`: `seeded` keeps the scenario's passkeys and sessions, so the owner is set up; `none` drops them,
     * as on a fresh engine whose owner has yet to open the setup link. Members and data stay either way.
     */
    readonly passkeys?: 'seeded' | 'none';
    /**
     * `MOCK_ONBOARDING`: overrides the onboarding state. Without it an engine whose owner is not seeded is paired before
     * setup (`no-project`), as a newly linked Reborn engine is; with the owner seeded `empty` is `pending` and the other
     * scenarios `completed`.
     */
    readonly onboarding?: OnboardingSeed;
    /**
     * `MOCK_LIVE_BROWSER=enabled`: every core advertises `browser-tab@1` and `manual-browser@1` whatever the capability list says, and starts
     * with the fake agent tab and sign-in allowlist.
     */
    readonly liveBrowser?: boolean;
    /** `MOCK_WALLET_DESKTOP`: opt into a fake host desktop or the same contract with no graphical host. */
    readonly walletDesktop?: 'available' | 'headless';
    /** `MOCK_VOICE=enabled`: every core advertises `voice-input@1` and `voice-output@1` whatever the capability list says. */
    readonly voice?: boolean;
    /** `PTBK_DASHBOARD_ATTENTION=off`: every core starts with the owner's notification counts switch off. */
    readonly dashboardAttention?: boolean;
    /** What a gateway session holds now (the session store's answer), so a role change ends live browser sessions. */
    readonly browserPermissions?: (memberId: MemberId, sessionId: SessionId) => ReadonlySet<Permission> | null;
}

export interface ResetInput {
    readonly seed: number;
    readonly scenario: Scenario;
    /** Keeps the current capabilities when absent. */
    readonly capabilities?: readonly CapabilityRef[];
}

export interface EngineRuntime {
    /** The current core; `reset` replaces it, so callers ask on every request. */
    core(): InMemoryEngineCore;
    controller(): InMemoryEngineController;
    current(): {
        readonly seed: number;
        readonly scenario: Scenario;
        readonly capabilities: readonly CapabilityRef[];
    };
    /** The live simulation on the current core; `reset` replaces it too. */
    simulation(): Simulation;
    /** The engine's time, shared by every core this runtime builds. */
    readonly clock: SimulationClock;
    /**
     * A new core from a new seed, with what the process reported so far applied again. The engine's time starts again
     * at the seed epoch while the simulation is paused (so a paused run is reproducible), and at the real time while it
     * runs.
     */
    reset(input: ResetInput): Promise<void>;
    /** Runs after every reset, e.g. to drop the gateway's sessions, which the new core does not list. */
    onReset(listener: () => void): void;
    /** The fake agent tab the current core started with; `null` without `liveBrowser`. */
    liveBrowserTab(): string | null;
    setDashboardUrl(url: string | null): void;
    /** `local` while the engine waits for `connect`, then `tunnel`; kept across resets like the dashboard URL. */
    setMode(mode: EngineIdentityInfo['mode']): void;
    setRelayStatus(relayHostname: string, status: RelayStatus): void;
    setHostnames(hostnames: readonly string[]): void;
    setHeartbeat(heartbeat: HeartbeatInfo): void;
    /** The UI bundle the loader serves (M-05); `null` once none is, as before the first install. */
    setUi(ui: UiBundleInfo | null): void;
    /** The UI loader's last update check (M-05); announced as `updates.changed` under `updates@1`. */
    setUiUpdateCheck(check: UiUpdateCheck): void;
    /**
     * The real UI loader behind `updates@1` (M-14), kept across resets. Until one is set, the core's fake release store
     * answers, moved by its levers.
     */
    setUiUpdater(updater: UiUpdater | null): void;
    /** The certificate served for the default hostname, after every issue or renewal. */
    setTlsCertificate(certificate: TlsCertificateInfo): void;
}

function clockSleep(clock: Clock): Sleep {
    return (ms, signal) =>
        new Promise((resolve, reject) => {
            if (signal.aborted) {
                reject(signal.reason as Error);
                return;
            }
            const abort = (): void => {
                cancel();
                reject(signal.reason as Error);
            };
            const cancel = clock.setTimeout(() => {
                signal.removeEventListener('abort', abort);
                resolve();
            }, ms);
            signal.addEventListener('abort', abort, { once: true });
        });
}

/**
 * The engine's state as one in-memory core from `@ptbk/engine-api`, seeded from (seed, scenario, epoch), with the
 * mock's policy (ownership on top of permissions), reply generator, fault-driven scans and connection tests, and the
 * live simulation. The core's timestamps come from the simulation clock; replies are paced in real time, so chat keeps
 * working while the simulation is paused.
 */
export async function createEngineRuntime(options: EngineRuntimeOptions): Promise<EngineRuntime> {
    const { identity, clock } = options;
    const startMs = (mode: SimulationMode): number => (mode === 'paused' ? options.epoch.getTime() : clock.nowMs());
    const simulationClock = createSimulationClock({
        real: clock,
        mode: options.simulation.mode,
        speed: options.simulation.speed,
        startMs: startMs(options.simulation.mode),
    });
    const sticky = {
        dashboardUrl: null as string | null,
        mode: identity.mode,
        relays: new Map<string, { readonly status: RelayStatus; readonly since: string }>(),
        hostnames: [identity.hostname] as readonly string[],
        heartbeat: { lastHeartbeat: null, clockSkew: null } as HeartbeatInfo,
        ui: null as UiBundleInfo | null,
        uiUpdateCheck: null as UiUpdateCheck | null,
        uiUpdater: null as UiUpdater | null,
        /** Once the loader reported anything, `ui` is its to set; before, the core's fake release store owns it. */
        loaderReports: false,
        tls: null as TlsCertificateInfo | null,
    };
    // Each core's own placeholder, so it comes back when a revocation leaves no bundle active.
    const placeholderUi = new WeakMap<InMemoryEngineCore, SecurityOverview['ui']>();
    const listeners: (() => void)[] = [];
    const effective = (capabilities: readonly CapabilityRef[]): readonly CapabilityRef[] => {
        const browser = options.liveBrowser === true ? withLiveBrowser(capabilities) : capabilities;
        const desktop =
            options.walletDesktop === undefined
                ? browser
                : [
                      ...browser,
                      ...[
                          KNOWN_CAPABILITIES.wallet,
                          KNOWN_CAPABILITIES.walletSignIn,
                          KNOWN_CAPABILITIES.walletDesktop,
                      ].filter((ref) => !supports({ capabilities: browser }, ref)),
                  ];
        return options.voice === true ? withVoice(desktop) : desktop;
    };
    let current = { seed: options.seed, scenario: options.scenario, capabilities: effective(options.capabilities) };
    const now = (): string => new Date(clock.nowMs()).toISOString().replace(/\.\d{3}Z$/, 'Z');

    async function build(
        seedValue: number,
        scenario: Scenario,
        capabilities: readonly CapabilityRef[],
    ): Promise<{
        readonly core: InMemoryEngineCore;
        readonly simulation: Simulation;
        readonly liveBrowserTab: string | null;
    }> {
        const seeded = await seedEngine({
            seed: seedValue,
            scenario,
            epoch: options.epoch,
            hostname: identity.hostname,
        });
        const withOwner = options.passkeys === 'none' ? { ...seeded, passkeys: [], sessions: [] } : seeded;
        const onboarding = options.onboarding ?? (options.passkeys === 'none' ? 'no-project' : undefined);
        const seed = onboarding === undefined ? withOwner : { ...withOwner, onboarding };
        const replyScript: ReplyScript = ({ agent, content, chatId, messageIndex }) => ({
            chunks: generateReply({
                seed: seedValue,
                // A test conversation has no chat; keyed by agent, the same transcript replays the same reply.
                chatId: chatId ?? `test-chat:${agent.id}`,
                messageIndex,
                agentName: agent.name,
                content,
                hostile: agent.name === HOSTILE_AGENT_NAME,
            }).chunks,
        });
        const settings =
            options.dashboardAttention === false && seed.settings !== undefined
                ? { settings: { ...seed.settings, dashboardAttention: false } }
                : {};
        const core = createInMemoryEngineCore({
            seed: {
                ...seed,
                ...settings,
                engine: {
                    engineId: identity.engineId,
                    name: seed.settings?.name ?? 'Mock engine',
                    hostname: identity.hostname,
                    dashboardUrl: sticky.dashboardUrl,
                    mode: sticky.mode,
                },
            },
            clock: { now: () => new Date(simulationClock.nowMs()) },
            member: { id: ownerOf(seed), role: 'owner' },
            replyScript,
            capabilities,
            authorizer: { can: decideOwnership },
            ...(options.browserPermissions === undefined ? {} : { browserPermissions: options.browserPermissions }),
            ...(options.walletDesktop === undefined ? {} : { walletDesktop: options.walletDesktop }),
            uploadPolicies: MOCK_UPLOAD_POLICIES,
            sleep: clockSleep(clock),
            checks: createEngineChecks({
                faults: options.faults,
                scans: createSeededSequence(hashSeed(seedValue, scenario, 'scans')),
                probes: createSeededSequence(hashSeed(seedValue, scenario, 'probes')),
            }),
        });
        core.controller.plugUiUpdater(sticky.uiUpdater);
        core.controller.updateSecurity({
            engine: { version: identity.version, releaseLogIndex: null },
            update: {
                status: 'none',
                policy: seed.settings?.updatePolicy.policy ?? 'auto',
                pinnedVersion: seed.settings?.updatePolicy.pinnedVersion ?? null,
                availableVersion: null,
                eligibleAt: null,
            },
        });
        applySecurity(core, true);
        const firstTask = seed.tasks?.[0]?.task;
        seedNotifications(core.controller, capabilities, {
            chatId: seed.chats?.[0]?.id,
            task: firstTask === undefined ? undefined : { id: firstTask.id, name: firstTask.name },
        });
        const liveBrowserTab =
            options.liveBrowser === true ? setUpLiveBrowser(core.controller, seed.chats?.[0]?.id).id : null;
        const simulation = createSimulation({
            controller: core.controller,
            clock: simulationClock,
            seed: seedValue,
            scenario,
            faults: options.faults,
            onError: options.onSimulationError,
        });
        return { core, simulation, liveBrowserTab };
    }

    /** Only the default hostname's certificate is tracked (`setTlsCertificate`); custom ones stay unreported. */
    function defaultCertificateStatus(): 'valid' | 'expired' | null {
        if (sticky.tls === null) return null;
        return Date.parse(sticky.tls.notAfter) > clock.nowMs() ? 'valid' : 'expired';
    }

    /** Without a loader, `ui` is set once and then left to the core's fake release store (`updates@1`). */
    function applySecurity(core: InMemoryEngineCore, initial = false): void {
        // Until a bundle is active the core's placeholder bundle stays, but a refused or failed check still shows.
        const overview = core.controller.updateSecurity({});
        if (!placeholderUi.has(core)) placeholderUi.set(core, overview.ui);
        const ui = sticky.ui ?? placeholderUi.get(core) ?? overview.ui;
        core.controller.updateSecurity({
            ...(sticky.tls === null ? {} : { tls: { ...overview.tls, ...sticky.tls } }),
            ...(initial || sticky.loaderReports ? { ui: { ...ui, lastUpdateCheck: sticky.uiUpdateCheck } } : {}),
            lastHeartbeat: sticky.heartbeat.lastHeartbeat,
            clockSkew: sticky.heartbeat.clockSkew,
            relays: [...sticky.relays].map(([hostname, relay]) => ({ hostname, ...relay })),
            hostnames: sticky.hostnames.map((hostname, index) =>
                index === 0
                    ? { hostname, kind: 'default' as const, certificateStatus: defaultCertificateStatus() }
                    : { hostname, kind: 'custom' as const },
            ),
        });
    }

    let engine = await build(current.seed, current.scenario, current.capabilities);
    let resetting: Promise<unknown> = Promise.resolve();

    return {
        core: () => engine.core,
        controller: () => engine.core.controller,
        current: () => current,
        simulation: () => engine.simulation,
        clock: simulationClock,
        reset(input) {
            // One at a time: two overlapping resets would each build a core, and the loser's simulation would run on.
            const next = resetting.then(async () => {
                const capabilities = effective(input.capabilities ?? current.capabilities);
                engine.simulation.stop();
                simulationClock.reset(startMs(simulationClock.mode()));
                engine = await build(input.seed, input.scenario, capabilities);
                current = { seed: input.seed, scenario: input.scenario, capabilities };
                for (const listener of listeners) listener();
            });
            resetting = next.catch(() => undefined);
            return next;
        },
        onReset(listener) {
            listeners.push(listener);
        },
        liveBrowserTab: () => engine.liveBrowserTab,
        setDashboardUrl(url) {
            sticky.dashboardUrl = url;
            engine.core.controller.updateEngine({ dashboardUrl: url });
        },
        setMode(mode) {
            sticky.mode = mode;
            engine.core.controller.updateEngine({ mode });
        },
        setRelayStatus(relayHostname, status) {
            if (sticky.relays.get(relayHostname)?.status === status) return;
            sticky.relays.set(relayHostname, { status, since: now() });
            applySecurity(engine.core);
        },
        setHeartbeat(heartbeat) {
            sticky.heartbeat = heartbeat;
            applySecurity(engine.core);
        },
        setUi(ui) {
            sticky.ui = ui;
            sticky.loaderReports = true;
            applySecurity(engine.core);
        },
        setUiUpdateCheck(check) {
            sticky.uiUpdateCheck = check;
            sticky.loaderReports = true;
            applySecurity(engine.core);
            if (supports({ capabilities: current.capabilities }, KNOWN_CAPABILITIES.updates)) {
                engine.core.controller.emit({ type: 'updates.changed', uiVersion: sticky.ui?.version ?? null });
            }
        },
        setUiUpdater(updater) {
            sticky.uiUpdater = updater;
            sticky.loaderReports = true;
            engine.core.controller.plugUiUpdater(updater);
        },
        setTlsCertificate(certificate) {
            sticky.tls = certificate;
            applySecurity(engine.core);
        },
        setHostnames(hostnames) {
            sticky.hostnames = [identity.hostname, ...hostnames.filter((name) => name !== identity.hostname)];
            applySecurity(engine.core);
        },
    };
}
