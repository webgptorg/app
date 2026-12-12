import { EngineVersion, Hostname } from '@ptbk/protocol';
import { describe, expect, it } from 'vitest';

import { createMemoryIdentityStore } from '../adapters/memory-identity-store';
import type { DashboardApi, UnlinkCall } from '../domain/dashboard/dashboard-api';
import type { RemovalAnswer } from '../domain/onboarding/operator-api';
import { registerEngine } from '../domain/registration/register';
import { createFakeClock } from '../testing/fake-clock';
import { createFakeDashboard } from '../testing/fake-dashboard';
import { createMemoryLogger } from '../testing/memory-logger';
import { createMemoryRegistrationStore } from '../testing/memory-registration-store';
import { createSeededRandom } from '../testing/seeded-random';
import { EXIT_CODE } from './exit-codes';
import { UNLINK_USAGE, UnlinkUsageError, parseUnlinkCommand, runUnlinkCommand } from './unlink-command';

const ENGINE_DOMAIN = Hostname.parse('engines.ptbk.test');
const DASHBOARD_URL = 'https://app.ptbk.test';

async function setup(options: { readonly register?: boolean } = {}) {
    const clock = createFakeClock(Date.parse('2026-12-02T10:00:00Z'));
    const dashboard = createFakeDashboard({
        clock,
        engineDomain: ENGINE_DOMAIN,
        relays: [Hostname.parse('relay-a.ptbk.test')],
        origin: DASHBOARD_URL,
    });
    const identityStore = createMemoryIdentityStore();
    const registrations = createMemoryRegistrationStore();
    const logger = createMemoryLogger();
    if (options.register !== false) {
        await registerEngine({
            store: registrations,
            identity: await identityStore.loadOrCreate(),
            dashboardUrl: DASHBOARD_URL,
            engineDomain: ENGINE_DOMAIN,
            api: dashboard.api,
            engineVersion: EngineVersion.parse('0.1.0'),
            linkCode: dashboard.issueLinkCode('org-a'),
            logger,
            signal: AbortSignal.timeout(5_000),
        });
    }
    const lines: string[] = [];
    let running: RemovalAnswer | null = null;
    let notified = 0;
    const deps = (api: DashboardApi = dashboard.api) => ({
        identityStore,
        registrations,
        api: () => api,
        logger,
        clock,
        random: createSeededRandom(9),
        say: (line: string) => lines.push(line),
        signal: AbortSignal.timeout(5_000),
        notifyRunning: () => {
            notified++;
            return Promise.resolve(running);
        },
    });
    return {
        dashboard,
        identityStore,
        registrations,
        lines,
        deps,
        notified: () => notified,
        runEngine: (answer: RemovalAnswer | null) => {
            running = answer;
        },
    };
}

const CONFIG = { engineDomain: ENGINE_DOMAIN };

function answering(dashboard: { readonly api: DashboardApi }, call: UnlinkCall): DashboardApi {
    return { ...dashboard.api, unlink: () => Promise.resolve(call) };
}

describe('parseUnlinkCommand', () => {
    it('takes nothing or --json', () => {
        expect(parseUnlinkCommand([])).toEqual({ json: false });
        expect(parseUnlinkCommand(['--json'])).toEqual({ json: true });
        for (const args of [['--offline'], ['--json', '--json']]) {
            expect(() => parseUnlinkCommand(args)).toThrow(UnlinkUsageError);
            expect(() => parseUnlinkCommand(args)).toThrow(UNLINK_USAGE);
        }
    });
});

describe('runUnlinkCommand', () => {
    it('removes the project, says so in ADR 0028 words and stops the running engine', async () => {
        const world = await setup();
        world.runEngine({ removed: true });
        const identity = await world.identityStore.loadOrCreate();
        const result = await runUnlinkCommand(CONFIG, world.deps());
        expect(result).toEqual({
            exitCode: EXIT_CODE.ok,
            report: {
                outcome: 'removed',
                engineId: identity.engineId,
                dashboardUrl: DASHBOARD_URL,
                removedAt: '2026-12-02T10:00:00Z',
            },
        });
        expect(world.lines).toEqual([
            '✓ Removed from app.ptbk.test on 2026-12-02. Your data is still on this server. Link again: `mock-engine connect --link <code>` (a new identity and address). Uninstall: stop the engine; its data stays in PTBK_DATA_DIR.',
            '✓ The running engine stopped connecting',
        ]);
        const again = await runUnlinkCommand(CONFIG, world.deps());
        expect(again.report.outcome).toBe('already-removed');
        expect(world.dashboard.unlinks).toHaveLength(1);
        expect(world.notified()).toBe(2);
    });

    it('works without a running engine', async () => {
        const world = await setup();
        expect((await runUnlinkCommand(CONFIG, world.deps())).exitCode).toBe(EXIT_CODE.ok);
        expect(world.lines).toHaveLength(1);
    });

    it('says there is nothing to unlink without a registration, and creates no key', async () => {
        const world = await setup({ register: false });
        expect(await runUnlinkCommand(CONFIG, world.deps())).toEqual({
            exitCode: EXIT_CODE.notLinked,
            report: { outcome: 'not-linked' },
        });
        expect(world.notified()).toBe(0);
    });

    it.each([
        [
            'a 404, from an old dashboard or an unknown engine',
            { kind: 'problem', status: 404, problem: { code: 'not-found', serverTime: null, reason: null } },
            EXIT_CODE.removeInDashboard,
            { outcome: 'not-found' },
            'Remove the project in the dashboard instead.',
        ],
        [
            'a stale timestamp',
            {
                kind: 'problem',
                status: 401,
                problem: { code: 'stale-timestamp', serverTime: '2026-12-02T10:02:00Z', reason: null },
            },
            EXIT_CODE.clockSkew,
            { outcome: 'stale-timestamp', clockSkewS: -120 },
            "this server's clock is -120 s off",
        ],
        [
            'a stale timestamp without serverTime',
            { kind: 'problem', status: 401, problem: { code: 'stale-timestamp', serverTime: null, reason: null } },
            EXIT_CODE.clockSkew,
            { outcome: 'stale-timestamp', clockSkewS: null },
            "this server's clock is off",
        ],
        [
            'a refused signature',
            { kind: 'problem', status: 401, problem: { code: 'bad-signature', serverTime: null, reason: null } },
            EXIT_CODE.answerRefused,
            { outcome: 'refused', status: 401, code: 'bad-signature' },
            'This is a bug',
        ],
        [
            'an answer that is no unlink response',
            { kind: 'invalid-response', status: 200 },
            EXIT_CODE.answerRefused,
            { outcome: 'invalid-response', status: 200 },
            'Not unlinked',
        ],
        [
            'no answer',
            { kind: 'unavailable', status: null },
            EXIT_CODE.unreachable,
            { outcome: 'unavailable', reason: 'no-answer' },
            'Cannot reach the Promptbook dashboard at app.ptbk.test (no answer)',
        ],
    ] as const)('exits with its own code for %s and stores nothing', async (_name, call, exitCode, report, said) => {
        const world = await setup();
        const result = await runUnlinkCommand(CONFIG, world.deps(answering(world.dashboard, call as UnlinkCall)));
        expect(result).toEqual({ exitCode, report });
        expect(world.lines.at(-1)).toContain(said);
        expect(world.lines.at(-1)).toMatch(/^✗ /);
        expect(await world.registrations.loadRemoval()).toBeNull();
        expect(world.notified()).toBe(0);
    });
});
