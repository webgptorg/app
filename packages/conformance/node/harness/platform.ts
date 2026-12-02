import type { TLSSocket } from 'node:tls';

import type { Hostname } from '@ptbk/protocol';

import type { BaseCheckContext, ConformanceCheck, ConformanceSuite, ConformanceTarget } from '../../src/index';
import type { TestCa } from '../pki/test-ca';
import type { EngineProcess } from './engine-process';
import type { LaunchEnv } from './launch-env';
import type { OperatorCommandRun } from './operator-command';

/** What the run expects of the engine; checks derive their waits and timeouts from it. */
export interface PlatformExpectations {
    /** The heartbeat interval the engine was started with: 60 s unless `--heartbeat-interval-s` overrides it. */
    readonly heartbeatIntervalMs: number;
    /**
     * True when the run told the engine to use another interval than the production one. The cadence check then
     * skips, so only a run at the default proves the production cadence.
     */
    readonly intervalOverridden: boolean;
    /** How long an engine may take from spawn to its first request to the platform. */
    readonly startTimeoutMs: number;
    /** How long a check watches for something that must not happen, such as a retry loop or a heartbeat. */
    readonly quietWindowMs: number;
}

/** The interval heartbeat.md fixes; a run that expects another one cannot pass the cadence check. */
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 60_000;
export const DEFAULT_START_TIMEOUT_MS = 30_000;
export const DEFAULT_QUIET_WINDOW_MS = 8000;

/** Anything a check starts that must be shut down when the check ends: a fake server, a relay, a store. */
export interface Closable {
    close(): Promise<void>;
}

export interface EngineOptions {
    /** Launch-contract variables, merged over the harness's own (`PTBK_DATA_DIR`, `PTBK_MODE`, …). */
    readonly env?: LaunchEnv;
    /** Default: a fresh path that does not exist yet, inside a private temporary directory. */
    readonly dataDir?: string;
    /**
     * `production` starts the run's production build (`--engine-production-cmd`) instead of the engine under test,
     * with the launch contract only: none of the target factory's engine-specific variables, which a production build
     * may rightly refuse. Only when `productionBuild` is true.
     */
    readonly build?: EngineBuild;
}

export type EngineBuild = 'under-test' | 'production';

/** How the engine API of an engine the harness started is reached, once a relay routes it (C-09). */
export interface EngineApiEndpoint {
    readonly baseUrl: URL;
    /** A fetch that reaches the engine's hostname through the relay and trusts the engine's certificate. */
    readonly fetch: typeof fetch;
    /**
     * A TLS connection to the engine's hostname by the same path, for what `fetch` cannot do, such as a WebSocket
     * upgrade. Absent where only `fetch` is known.
     */
    readonly connect?: () => Promise<TLSSocket>;
}

/**
 * Engine-specific access to the engine API: how a session is obtained is the engine's own business (the open
 * "conformance sessions" point, ENG-99). The mock engine's factory turns on its dev-only control listener per engine.
 */
export interface EngineTargetFactory {
    /** Engine-specific variables for each new engine, decided before it is spawned and kept across restarts. */
    engineEnv(): Promise<Readonly<Record<string, string>>>;
    /** A target for that engine. `session()` asks the engine each time, so it works again after a restart. */
    target(engine: EngineProcess, endpoint: EngineApiEndpoint): ConformanceTarget;
    /**
     * The CA (PEM) the engine's own TLS certificates chain to in a conformance run, if the factory knows it (the
     * mock: its dev CA). Without it, checks that reach the engine through a relay verify only name and dates.
     */
    certificateAuthority?(engine: EngineProcess): Promise<string | null>;
}

/** Everything a platform check gets. Resources it obtains through it are released after the check, newest first. */
export interface PlatformCheckContext extends BaseCheckContext {
    /** The run's CA; the engine trusts it through `NODE_EXTRA_CA_CERTS`. Name-constrained to `localhost`. */
    readonly ca: TestCa;
    /** The engine domain the engine is started with (`PTBK_ENGINE_DOMAIN`). */
    readonly engineDomain: Hostname;
    readonly expectations: PlatformExpectations;
    /** Whether the run can start a production build of the engine; checks that need one skip otherwise. */
    readonly productionBuild: boolean;
    /** A new private (0700) directory, removed after the check. */
    tempDir(label: string): Promise<string>;
    /** A new engine, not started yet, with a fresh empty data directory unless one is given; stopped after the check. */
    engine(options?: EngineOptions): Promise<EngineProcess>;
    /** Registers a fake server or other fixture for teardown and returns it. */
    use<T extends Closable>(fixture: T): T;
    /**
     * A fixture the checks of one suite share, such as one engine for the whole `engine-api` suite. The first check
     * that asks opens it, in a scope of its own: engines, fixtures and directories it obtains last until the suite's
     * last check ended, and its signal is the run's, not that check's. Later checks get the same promise, so a failed
     * open fails each of them at once. A failed check's report also carries the output of the fixture's engines.
     */
    suiteFixture<T>(suite: string, open: (scope: PlatformCheckContext) => Promise<T>): Promise<T>;
    /** The engine API of an engine, or null when the run has no way to get sessions for it. */
    engineTarget(engine: EngineProcess, endpoint: EngineApiEndpoint): ConformanceTarget | null;
    /** The trust anchor of the engine's own certificates, from the target factory; null when unknown. */
    engineCertificateAuthority(engine: EngineProcess): Promise<string | null>;
    /**
     * Runs the engine's `unlink` command (`--engine-unlink-cmd`) next to `engine`, with its environment; null when the
     * run has none, and the checks that need it skip.
     */
    readonly unlink: ((engine: EngineProcess) => Promise<OperatorCommandRun>) | null;
}

export interface PlatformCheck extends ConformanceCheck<PlatformCheckContext> {
    /** A longer per-check timeout than the run's, for checks that wait for several heartbeats. */
    timeoutMs?(expectations: PlatformExpectations): number;
}

export interface PlatformSuite extends ConformanceSuite<PlatformCheckContext> {
    readonly checks: readonly PlatformCheck[];
}
