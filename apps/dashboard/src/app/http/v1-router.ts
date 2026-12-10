import {
    EngineId,
    HEARTBEAT_MAX_BODY_BYTES,
    HEARTBEAT_SIGNATURE_HEADER,
    HeartbeatReply,
    REGISTER_PATH,
    REGISTER_REQUEST_MAX_BYTES,
    REGISTRATION_ERROR_CODE,
    RegisterEngineRequest,
    RegisterEngineResponse,
    UNLINK_ERROR_CODE,
    UNLINK_REQUEST_MAX_BYTES,
    UNLINK_SIGNATURE_HEADER,
    UnlinkResponse,
} from '@ptbk/protocol';
import { Hono } from 'hono';
import { z } from 'zod';

import type { EngineCreationPolicy } from '../../domain/registration/engine-creation-policy';
import { unlinkEngine } from '../../domain/engines/unlink-engine';
import { registerEngine } from '../../domain/registration/register-engine';
import { ingestHeartbeat } from '../../domain/status/ingest-heartbeat';
import { handleHeartbeatV2, type HeartbeatV2Result } from '../../domain/teams/member-access';
import { memberAccessDeps } from './team-routes';
import { defineRoute, NO_CONTENT, NO_INPUT, RAW_BODY } from '../../shared/api/contract';
import { environmentSchema } from '../../shared/environment';
import type { DashboardDeps } from '../deps';
import type { RouteBinder } from './bind-route';

export const V1_MOUNT = '/v1';

export const healthRoute = defineRoute({
    method: 'GET',
    path: '/v1/health',
    auth: 'public',
    permission: null,
    rateLimit: 'public-read-ip',
    input: NO_INPUT,
    output: z.strictObject({ ok: z.literal(true), environment: environmentSchema }),
    errorCodes: [],
});

/**
 * C-03's registration contract. The binder applies the per-IP limit, the size cap and the strict parse in that order;
 * the handler verifies the engine's signature before it reads anything.
 */
export const registerRoute = defineRoute({
    method: 'POST',
    path: REGISTER_PATH,
    auth: 'engine-signature',
    permission: null,
    rateLimit: 'registration-ip',
    input: { ...NO_INPUT, body: RegisterEngineRequest, maxBodyBytes: REGISTER_REQUEST_MAX_BYTES },
    output: RegisterEngineResponse,
    errorCodes: Object.values(REGISTRATION_ERROR_CODE),
});

/** The problem codes of C-03's `verifyHeartbeat` outcomes; `stale-timestamp` carries `serverTime`. */
export const HEARTBEAT_ERROR_CODE = Object.freeze({
    badSignatureHeader: 'bad-signature-header',
    badSignature: 'bad-signature',
    invalidBody: 'invalid-body',
    engineMismatch: 'engine-mismatch',
    replayedSeq: 'replayed-seq',
    staleTimestamp: 'stale-timestamp',
} as const);

const SIGNATURE_HEADER = HEARTBEAT_SIGNATURE_HEADER.toLowerCase();

/**
 * C-03's heartbeat (Interface 4). Limited per IP, then per engine, then capped at 4 KiB; the body reaches the engine's
 * Durable Object as received, where `verifyHeartbeat` checks the signature before anything parses it. A malformed or
 * oversized signature header counts as a missing one, so every header problem is C-03's `bad-signature-header`.
 */
export const heartbeatRoute = defineRoute({
    method: 'POST',
    path: '/v1/engines/:engineId/heartbeat',
    auth: 'engine-signature',
    permission: null,
    rateLimit: 'heartbeat-ip',
    engineRateLimit: 'heartbeat-engine',
    input: {
        params: z.strictObject({ engineId: EngineId }),
        query: null,
        headers: z.strictObject({ [SIGNATURE_HEADER]: z.string().max(256).optional().catch(undefined) }),
        body: RAW_BODY,
        maxBodyBytes: HEARTBEAT_MAX_BODY_BYTES,
    },
    // 204 to a v1 heartbeat; a v2 one gets the revocations the engine still owes an ack (ADR 0018).
    output: z.union([NO_CONTENT, HeartbeatReply]),
    errorCodes: [...Object.values(HEARTBEAT_ERROR_CODE), REGISTRATION_ERROR_CODE.engineSuspended],
});

const UNLINK_HEADER = UNLINK_SIGNATURE_HEADER.toLowerCase();

/**
 * ADR 0028's unlink (`ptbk unlink`): an engine removes itself with a request signed by its key. Limited per IP, then
 * capped at 1 KiB; the handler checks the header, looks up the key registered for the path's ID and verifies the
 * signature over the raw bytes before anything parses them, and only then counts the engine's own limit. A malformed or oversized header counts as a
 * missing one, and either is `bad-signature`.
 */
export const unlinkRoute = defineRoute({
    method: 'POST',
    path: '/v1/engines/:engineId/unlink',
    auth: 'engine-signature',
    permission: null,
    rateLimit: 'unlink-ip',
    input: {
        params: z.strictObject({ engineId: EngineId }),
        query: null,
        headers: z.strictObject({ [UNLINK_HEADER]: z.string().max(256).optional().catch(undefined) }),
        body: RAW_BODY,
        maxBodyBytes: UNLINK_REQUEST_MAX_BYTES,
    },
    output: UnlinkResponse,
    errorCodes: [...Object.values(UNLINK_ERROR_CODE), 'rate-limited'],
});

/** Machine API for engines. Cookies are ignored here. */
export function createV1Router(
    deps: Pick<
        DashboardDeps,
        | 'config'
        | 'clock'
        | 'random'
        | 'logger'
        | 'metrics'
        | 'linkCodes'
        | 'store'
        | 'engines'
        | 'teams'
        | 'memberKey'
        | 'links'
        | 'email'
        | 'heartbeatEngines'
        | 'engineStatus'
        | 'usage'
        | 'notifications'
        | 'unlinkNonces'
        | 'rateLimiter'
    > & {
        readonly policy: EngineCreationPolicy;
        readonly routes: RouteBinder;
    },
): Hono {
    const router = new Hono();
    deps.routes.bind(router, V1_MOUNT, healthRoute, () =>
        Promise.resolve({ kind: 'ok', body: { ok: true, environment: deps.config.environment } }),
    );
    const registration = {
        ...deps,
        store: deps.store.accounts,
        engineDomain: deps.config.engineDomain,
        relays: deps.config.relays.map((relay) => relay.relayId),
    };
    deps.routes.bind(router, V1_MOUNT, registerRoute, async ({ input, request }) => {
        const outcome = await registerEngine(registration, input.body, request.signal);
        deps.metrics.record({ name: 'ptbk_dashboard_registrations_total', outcome: outcome.kind });
        switch (outcome.kind) {
            case 'registered':
                request.waitUntil(
                    deps.usage.record([
                        {
                            event: 'engine.linked',
                            orgId: outcome.orgId,
                            userId: null,
                            engineId: outcome.response.engineId,
                            props: { mode: input.body.mode, relinked: outcome.relinked },
                        },
                    ]),
                );
                return { kind: 'ok', body: outcome.response };
            case 'invalid-link-code':
            case 'bad-signature':
                return { kind: 'problem', status: 401, code: outcome.kind };
            case 'engine-suspended':
                return { kind: 'problem', status: 403, code: outcome.kind, extensions: { reason: outcome.reason } };
            case 'not-entitled':
            case 'engine-limit':
                return { kind: 'problem', status: 403, code: outcome.kind };
            case 'engine-exists':
                return { kind: 'problem', status: 409, code: outcome.kind };
        }
    });
    deps.routes.bind(router, V1_MOUNT, heartbeatRoute, async ({ input, request }) => {
        const outcome = await ingestHeartbeat(deps, {
            engineId: input.params.engineId,
            rawBody: input.body,
            signatureHeader: input.headers[SIGNATURE_HEADER] ?? null,
        });
        deps.metrics.record({ name: 'ptbk_dashboard_heartbeats_total', outcome: outcome.kind });
        switch (outcome.kind) {
            case 'accepted': {
                if (outcome.heartbeat.v === 1) {
                    return { kind: 'ok', body: undefined, status: 204 };
                }
                const { reply, deliver, usage } = await handleHeartbeatV2(
                    memberAccessDeps(deps),
                    input.params.engineId,
                    outcome.heartbeat,
                );
                request.waitUntil(sendAccessEmails(deps, deliver));
                request.waitUntil(deps.usage.record(usage));
                return { kind: 'ok', body: reply };
            }
            case 'unknown-engine':
                return { kind: 'problem', status: 404, code: 'not-found' };
            case 'engine-suspended':
                return {
                    kind: 'problem',
                    status: 403,
                    code: REGISTRATION_ERROR_CODE.engineSuspended,
                    ...(outcome.reason === null ? {} : { extensions: { reason: outcome.reason } }),
                };
            case 'bad-signature-header':
                return { kind: 'problem', status: 401, code: HEARTBEAT_ERROR_CODE.badSignatureHeader };
            case 'bad-signature':
                return { kind: 'problem', status: 401, code: HEARTBEAT_ERROR_CODE.badSignature };
            case 'invalid-body':
                return { kind: 'problem', status: 400, code: HEARTBEAT_ERROR_CODE.invalidBody };
            case 'engine-mismatch':
                return { kind: 'problem', status: 400, code: HEARTBEAT_ERROR_CODE.engineMismatch };
            case 'replayed-seq':
                return { kind: 'problem', status: 409, code: HEARTBEAT_ERROR_CODE.replayedSeq };
            case 'stale-ts':
                return {
                    kind: 'problem',
                    status: 401,
                    code: HEARTBEAT_ERROR_CODE.staleTimestamp,
                    extensions: { serverTime: outcome.serverTime },
                };
        }
    });
    deps.routes.bind(router, V1_MOUNT, unlinkRoute, async ({ input, request }) => {
        const outcome = await unlinkEngine(
            { ...deps, nonces: deps.unlinkNonces, dashboardOrigin: deps.config.dashboardOrigin },
            {
                engineId: input.params.engineId,
                rawBody: input.body,
                signatureHeader: input.headers[UNLINK_HEADER] ?? null,
                signal: request.signal,
            },
            (task) => {
                request.waitUntil(task);
            },
        );
        switch (outcome.kind) {
            case 'removed':
                return { kind: 'ok', body: { v: 1 as const, removed: true as const } };
            case 'not-found':
                return { kind: 'problem', status: 404, code: UNLINK_ERROR_CODE.notFound };
            case 'bad-signature':
                return { kind: 'problem', status: 401, code: UNLINK_ERROR_CODE.badSignature };
            case 'invalid-body':
                return { kind: 'problem', status: 400, code: UNLINK_ERROR_CODE.invalidBody };
            case 'replayed-nonce':
                return { kind: 'problem', status: 409, code: UNLINK_ERROR_CODE.replayedNonce };
            case 'rate-limited':
                return { kind: 'problem', status: 429, code: 'rate-limited' };
            case 'stale-ts':
                return {
                    kind: 'problem',
                    status: 401,
                    code: UNLINK_ERROR_CODE.staleTimestamp,
                    extensions: { serverTime: outcome.serverTime },
                };
        }
    });
    return router;
}

const EMAIL_TIMEOUT_MS = 30_000;

async function sendAccessEmails(
    deps: Pick<DashboardDeps, 'email' | 'logger' | 'notifications'>,
    deliver: HeartbeatV2Result['deliver'],
): Promise<void> {
    const signal = AbortSignal.timeout(EMAIL_TIMEOUT_MS);
    try {
        await deliver({
            send: (message) => deps.email.send(message, signal),
            notifications: deps.notifications,
            signal,
        });
    } catch (error) {
        deps.logger.error('heartbeat.access-email-failed', { error: error instanceof Error ? error.name : 'unknown' });
    }
}
