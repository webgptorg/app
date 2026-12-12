import type { Clock } from '../domain/clock';
import type { DashboardApi } from '../domain/dashboard/dashboard-api';
import type { IdentityStore } from '../domain/identity/engine-identity';
import type { Logger } from '../domain/logger';
import type { RemovalAnswer } from '../domain/onboarding/operator-api';
import type { Random } from '../domain/random';
import type { RegistrationStore } from '../domain/registration/registration';
import type { UnlinkOutcome } from '../domain/registration/unlink';
import { unlinkEngine } from '../domain/registration/unlink';
import type { ParsedMockEngineConfig } from './config';
import type { ExitCode } from './exit-codes';
import { EXIT_CODE } from './exit-codes';
import type { Say } from './operator-lines';
import { DONE, FAILED } from './operator-lines';
import { ENGINE_COMMAND, removedSentence } from './registration-messages';

export const UNLINK_USAGE = 'usage: unlink [--json]';

export class UnlinkUsageError extends Error {
    constructor() {
        super(UNLINK_USAGE);
        this.name = 'UnlinkUsageError';
    }
}

export function parseUnlinkCommand(args: readonly string[]): { readonly json: boolean } {
    if (args.length === 0) return { json: false };
    if (args.length === 1 && args[0] === '--json') return { json: true };
    throw new UnlinkUsageError();
}

export interface UnlinkCommandDeps {
    readonly identityStore: IdentityStore;
    readonly registrations: RegistrationStore;
    readonly api: (dashboardUrl: string) => DashboardApi;
    readonly logger: Logger;
    readonly clock: Clock;
    readonly random: Random;
    readonly say: Say;
    readonly signal: AbortSignal;
    /** Tells an engine running from this data directory to stop connecting; null if none answers. */
    readonly notifyRunning: () => Promise<RemovalAnswer | null>;
}

/** The `--json` report: nothing in it is secret (never the nonce or the signature). */
export type UnlinkReport =
    | {
          readonly outcome: 'removed' | 'already-removed';
          readonly engineId: string;
          readonly dashboardUrl: string;
          readonly removedAt: string;
      }
    | { readonly outcome: 'not-linked' | 'not-found' }
    | { readonly outcome: 'stale-timestamp'; readonly clockSkewS: number | null }
    | { readonly outcome: 'refused'; readonly status: number; readonly code: string }
    | { readonly outcome: 'invalid-response'; readonly status: number }
    | { readonly outcome: 'unavailable'; readonly reason: string };

export interface UnlinkResult {
    readonly report: UnlinkReport;
    readonly exitCode: ExitCode;
}

function hostOf(url: string): string {
    return new URL(url).host;
}

const UNAVAILABLE_WORDS: Readonly<Record<Extract<UnlinkOutcome, { kind: 'unavailable' }>['reason'], string>> = {
    'no-answer': 'no answer',
    'error-status': 'error answer',
    'rate-limited': 'too many attempts',
};

function resultOf(outcome: UnlinkOutcome): UnlinkResult & { readonly sentence: string } {
    switch (outcome.kind) {
        case 'removed':
        case 'already-removed': {
            const { engineId, dashboardUrl, removedAt } = outcome.removal;
            return {
                report: { outcome: outcome.kind, engineId, dashboardUrl, removedAt },
                exitCode: EXIT_CODE.ok,
                sentence: `${DONE} ${removedSentence(outcome.removal)}`,
            };
        }
        case 'not-linked':
            return {
                report: { outcome: 'not-linked' },
                exitCode: EXIT_CODE.notLinked,
                sentence: `${FAILED} This engine is not linked to a Promptbook dashboard, so there is nothing to unlink.`,
            };
        case 'not-found':
            return {
                report: { outcome: 'not-found' },
                exitCode: EXIT_CODE.removeInDashboard,
                sentence: `${FAILED} The dashboard at ${hostOf(outcome.dashboardUrl)} cannot unlink this project from here. Remove the project in the dashboard instead.`,
            };
        case 'stale-timestamp':
            return {
                report: { outcome: 'stale-timestamp', clockSkewS: outcome.skewS },
                exitCode: EXIT_CODE.clockSkew,
                sentence: `${FAILED} The dashboard refused the request because this server's clock is ${
                    outcome.skewS === null ? 'off' : `${String(outcome.skewS)} s off`
                }. Fix the clock (NTP), then run \`${ENGINE_COMMAND} unlink\` again.`,
            };
        case 'refused':
            return {
                report: { outcome: 'refused', status: outcome.status, code: outcome.code },
                exitCode: EXIT_CODE.answerRefused,
                sentence: `${FAILED} The dashboard refused the request (${outcome.code}). Not unlinked. This is a bug; report it with the time.`,
            };
        case 'invalid-response':
            return {
                report: { outcome: 'invalid-response', status: outcome.status },
                exitCode: EXIT_CODE.answerRefused,
                sentence: `${FAILED} The dashboard's answer was not an unlink confirmation. Not unlinked; check the project in the dashboard.`,
            };
        case 'unavailable':
            return {
                report: { outcome: 'unavailable', reason: outcome.reason },
                exitCode: EXIT_CODE.unreachable,
                sentence: `${FAILED} Cannot reach the Promptbook dashboard at ${hostOf(outcome.dashboardUrl)} (${UNAVAILABLE_WORDS[outcome.reason]}). Check the network and any proxy, then run \`${ENGINE_COMMAND} unlink\` again.`,
            };
    }
}

/**
 * `unlink [--json]` (the mock's `ptbk unlink`, ADR 0028 c): removes this project from its dashboard with a request
 * signed by the engine key, then tells a running engine to stop connecting. Works without a dashboard session, and
 * without the engine running.
 */
export async function runUnlinkCommand(
    config: Pick<ParsedMockEngineConfig, 'engineDomain'>,
    deps: UnlinkCommandDeps,
): Promise<UnlinkResult> {
    const linked = (await deps.registrations.load()) !== null || (await deps.registrations.loadRemoval()) !== null;
    // Without anything stored there is no key to sign with, and creating one here would only leave a stray identity.
    const outcome: UnlinkOutcome = linked
        ? await unlinkEngine({
              store: deps.registrations,
              identity: await deps.identityStore.loadOrCreate(),
              engineDomain: config.engineDomain,
              api: deps.api,
              clock: deps.clock,
              random: deps.random,
              logger: deps.logger,
              signal: deps.signal,
          })
        : { kind: 'not-linked' };
    const result = resultOf(outcome);
    deps.say(result.sentence);
    if (outcome.kind === 'removed' || outcome.kind === 'already-removed') {
        const answer = await deps.notifyRunning();
        if (answer?.removed === true) deps.say(`${DONE} The running engine stopped connecting`);
    }
    return { report: result.report, exitCode: result.exitCode };
}
