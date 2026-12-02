import type { Hostname } from '@ptbk/protocol';
import { UNLINK_ERROR_CODE, buildUnlinkRequest, newUnlinkNonce, signUnlink } from '@ptbk/protocol';

import type { Clock } from '../clock';
import type { DashboardApi } from '../dashboard/dashboard-api';
import { isoSeconds } from '../heartbeat/build-heartbeat';
import type { EngineIdentity } from '../identity/engine-identity';
import { signerOf } from '../identity/engine-identity';
import type { Logger } from '../logger';
import type { Random } from '../random';
import { loadRegistration } from './register';
import type { RegistrationStore, Removal } from './registration';

export type UnlinkOutcome =
    /** The dashboard removed the project; the removal is stored. */
    | { readonly kind: 'removed'; readonly removal: Removal }
    /** The engine already knew it was removed: nothing was sent. */
    | { readonly kind: 'already-removed'; readonly removal: Removal }
    | { readonly kind: 'not-linked' }
    /** 404: an engine ID the dashboard does not know, or a dashboard without the route. */
    | { readonly kind: 'not-found'; readonly dashboardUrl: string }
    /** Local clock minus the dashboard's `serverTime`; null when the answer carried none. */
    | { readonly kind: 'stale-timestamp'; readonly skewS: number | null }
    /** `bad-signature`, `invalid-body`, `replayed-nonce` or a code this build does not know: a bug, not retried. */
    | { readonly kind: 'refused'; readonly status: number; readonly code: string }
    | { readonly kind: 'invalid-response'; readonly status: number }
    | {
          readonly kind: 'unavailable';
          readonly dashboardUrl: string;
          readonly reason: 'no-answer' | 'error-status' | 'rate-limited';
      };

export interface UnlinkDeps {
    readonly store: RegistrationStore;
    readonly identity: EngineIdentity;
    readonly engineDomain: Hostname;
    /** The dashboard's API at the origin of the stored registration. */
    readonly api: (dashboardUrl: string) => DashboardApi;
    readonly clock: Clock;
    readonly random: Random;
    readonly logger: Logger;
    readonly signal: AbortSignal;
}

/** The removal recorded for this engine's own identity; one recorded for an earlier key does not stop this one. */
export async function removalOf(store: RegistrationStore, identity: EngineIdentity): Promise<Removal | null> {
    const removal = await store.loadRemoval();
    return removal?.engineId === identity.engineId ? removal : null;
}

/**
 * `unlink` (ADR 0028 c): the engine removes itself from the dashboard of its registration with a request signed by
 * its own key, bound to that dashboard's origin, with a fresh nonce for every attempt. Only a 200 stores the removal.
 * The signature and nonce are never logged.
 */
export async function unlinkEngine(deps: UnlinkDeps): Promise<UnlinkOutcome> {
    const known = await removalOf(deps.store, deps.identity);
    if (known !== null) return { kind: 'already-removed', removal: known };
    const stored = await deps.store.load();
    if (stored === null) return { kind: 'not-linked' };
    const registration = await loadRegistration({
        store: deps.store,
        identity: deps.identity,
        dashboardUrl: stored.dashboardUrl,
        engineDomain: deps.engineDomain,
    });
    const { engineId, dashboardUrl } = registration ?? stored;
    const ts = isoSeconds(deps.clock.nowMs());
    const body = buildUnlinkRequest({ engineId, ts, nonce: newUnlinkNonce(deps.random) });
    const signature = await signUnlink(signerOf(deps.identity), new URL(dashboardUrl).origin, body, deps.signal);
    const call = await deps.api(dashboardUrl).unlink(engineId, body, signature, deps.signal);
    switch (call.kind) {
        case 'removed': {
            const removal: Removal = Object.freeze({ engineId, dashboardUrl, removedAt: ts });
            await deps.store.saveRemoval(removal);
            deps.logger.warn('unlink.removed', { engineId });
            return { kind: 'removed', removal };
        }
        case 'invalid-response':
            deps.logger.warn('unlink.invalid-response', { status: call.status });
            return { kind: 'invalid-response', status: call.status };
        case 'unavailable':
            deps.logger.warn('unlink.unavailable', call.status === null ? {} : { status: call.status });
            return { kind: 'unavailable', dashboardUrl, reason: call.status === null ? 'no-answer' : 'error-status' };
        case 'problem': {
            const { code, serverTime } = call.problem;
            deps.logger.warn('unlink.refused', { status: call.status, code });
            if (call.status === 404) return { kind: 'not-found', dashboardUrl };
            if (call.status === 429) return { kind: 'unavailable', dashboardUrl, reason: 'rate-limited' };
            if (call.status >= 500) return { kind: 'unavailable', dashboardUrl, reason: 'error-status' };
            if (code === UNLINK_ERROR_CODE.staleTimestamp) {
                const skewS =
                    serverTime === null ? null : Math.round((deps.clock.nowMs() - Date.parse(serverTime)) / 1000);
                return { kind: 'stale-timestamp', skewS };
            }
            return { kind: 'refused', status: call.status, code };
        }
    }
}
