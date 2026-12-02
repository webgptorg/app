import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createMemoryLogger } from '../../adapters/memory-logger';
import type { ActiveSession } from '../../domain/auth/account';
import { createAuthorizer, type Actor } from '../../domain/authz/authorizer';
import { DASHBOARD_POLICY } from '../../domain/authz/policy';
import { orgIdSchema, relayTokenIdSchema, userIdSchema } from '../../domain/ids';
import type { RateLimitOutcome } from '../../domain/ports/rate-limiter';
import { defineRoute, NO_CONTENT, NO_INPUT, RAW_BODY, type RouteContract } from '../../shared/api/contract';
import { createRouteBinder, type RouteHandler } from './bind-route';

const ENGINE = 'a'.repeat(26);
const TOKEN = 'T'.repeat(43);
const USER = userIdSchema.parse('u'.repeat(26));
const ORG = orgIdSchema.parse('o'.repeat(26));

const renameEngine = defineRoute({
    method: 'POST',
    path: '/api/engines/:engineId/name',
    auth: 'public',
    permission: null,
    rateLimit: 'public-read-ip',
    input: {
        params: z.strictObject({ engineId: z.string().regex(/^[a-z2-7]{26}$/) }),
        query: z.strictObject({ dryRun: z.enum(['true', 'false']).optional() }),
        headers: z.strictObject({ 'x-request-kind': z.enum(['rename']).optional() }),
        body: z.strictObject({ name: z.string().min(1).max(64) }),
        maxBodyBytes: 256,
    },
    output: z.strictObject({ name: z.string() }),
    errorCodes: ['engine-not-found'],
});

const sessionRoute = defineRoute({
    method: 'GET',
    path: '/api/me',
    auth: 'session',
    permission: 'account.read',
    rateLimit: null,
    input: NO_INPUT,
    output: z.strictObject({ userId: z.string() }),
    errorCodes: [],
});

function actor(overrides: Partial<Actor> = {}): Actor {
    return {
        userId: USER,
        orgId: ORG,
        orgRole: 'owner',
        platformRole: 'none',
        recoveredAt: null,
        steppedUpAt: null,
        ...overrides,
    };
}

function harness(options: { readonly limit?: RateLimitOutcome; readonly session?: ActiveSession | null } = {}) {
    const logger = createMemoryLogger();
    const seen: unknown[] = [];
    const binder = createRouteBinder({
        authorizer: createAuthorizer({ clock: { nowMs: () => 0 }, policy: DASHBOARD_POLICY }),
        rateLimiter: { consume: () => Promise.resolve(options.limit ?? 'allowed') },
        logger,
        resolveSession: (token) => Promise.resolve(token === TOKEN ? (options.session ?? null) : null),
        resolveTeamRole: () => Promise.resolve(null),
        authenticateRelay: () => Promise.resolve(null),
        routeTemplates: new WeakMap(),
        signatures: { 'stripe-signature': () => Promise.resolve({ kind: 'invalid' }) },
    });
    const router = new Hono();
    binder.bind(router, '/api', renameEngine, ({ input }) => {
        seen.push(input);
        return Promise.resolve(
            input.body.name === 'missing'
                ? { kind: 'problem', status: 404, code: 'engine-not-found' }
                : { kind: 'ok', body: { name: input.body.name }, setCookies: ['a=1', 'b=2'] },
        );
    });
    binder.bind(router, '/api', sessionRoute, ({ session }) =>
        Promise.resolve({ kind: 'ok', body: { userId: session.user.id } }),
    );
    const app = new Hono();
    app.route('/api', router);
    return { app, seen, logger, binder };
}

function post(app: Hono, path: string, body: string, headers: Record<string, string> = {}): Promise<Response> {
    return Promise.resolve(
        app.request(path, { method: 'POST', body, headers: { 'Content-Type': 'application/json', ...headers } }),
    );
}

const signedRoute = defineRoute({
    method: 'POST',
    path: '/webhooks/test',
    auth: 'stripe-signature',
    permission: null,
    rateLimit: 'webhook-ip',
    input: {
        params: null,
        query: null,
        headers: z.strictObject({ 'stripe-signature': z.string().max(64) }),
        body: z.strictObject({ id: z.string() }),
        maxBodyBytes: 64,
    },
    output: z.strictObject({ id: z.string() }),
    errorCodes: ['invalid-signature'],
});

/** A route signed like Stripe's: the verifier accepts the bytes `{"id":"evt"}` signed `good` and returns `payload`. */
function signedHarness(payload: unknown = { id: 'evt' }) {
    const verified: { bytes: string; signature: string }[] = [];
    const seen: unknown[] = [];
    const binder = createRouteBinder({
        authorizer: createAuthorizer({ clock: { nowMs: () => 0 }, policy: DASHBOARD_POLICY }),
        rateLimiter: { consume: () => Promise.resolve('allowed') },
        logger: createMemoryLogger(),
        resolveSession: () => Promise.reject(new Error('signed routes never read a session')),
        resolveTeamRole: () => Promise.resolve(null),
        authenticateRelay: () => Promise.reject(new Error('signed routes never read a relay key')),
        routeTemplates: new WeakMap(),
        signatures: {
            'stripe-signature': (bytes, signature) => {
                verified.push({ bytes: new TextDecoder().decode(bytes), signature });
                return Promise.resolve(signature === 'good' ? { kind: 'verified', payload } : { kind: 'invalid' });
            },
        },
    });
    const router = new Hono();
    binder.bind(router, '/webhooks', signedRoute, ({ input, session }) => {
        seen.push({ input, session });
        return Promise.resolve({ kind: 'ok', body: { id: input.body.id } });
    });
    const app = new Hono();
    app.route('/webhooks', router);
    return { app, verified, seen };
}

const session = (overrides: Partial<Actor> = {}) => ({ user: { id: USER }, actor: actor(overrides) }) as ActiveSession;

describe('route binder', () => {
    it('passes validated params, query, declared headers and body to the handler', async () => {
        const { app, seen } = harness();
        const response = await post(app, `/api/engines/${ENGINE}/name?dryRun=true`, '{"name":"Office"}', {
            'X-Request-Kind': 'rename',
            'X-Other': 'ignored',
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ name: 'Office' });
        expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
        expect(seen).toEqual([
            {
                params: { engineId: ENGINE },
                query: { dryRun: 'true' },
                headers: { 'x-request-kind': 'rename' },
                body: { name: 'Office' },
            },
        ]);
    });

    it('answers a declared error code as problem+json', async () => {
        const response = await post(harness().app, `/api/engines/${ENGINE}/name`, '{"name":"missing"}');
        expect(response.status).toBe(404);
        expect(response.headers.get('Content-Type')).toBe('application/problem+json');
        expect(await response.json()).toMatchObject({ status: 404, code: 'engine-not-found' });
    });

    it.each([
        ['a bad param', `/api/engines/NOT-AN-ID/name`, '{"name":"Office"}', {}],
        ['an unknown query field', `/api/engines/${ENGINE}/name?debug=1`, '{"name":"Office"}', {}],
        ['a bad declared header', `/api/engines/${ENGINE}/name`, '{"name":"Office"}', { 'X-Request-Kind': '<script>' }],
        ['an unknown body field', `/api/engines/${ENGINE}/name`, '{"name":"Office","isAdmin":true}', {}],
        ['malformed JSON', `/api/engines/${ENGINE}/name`, '{"name":<script>', {}],
        ['invalid UTF-8', `/api/engines/${ENGINE}/name`, '�', {}],
    ])('rejects %s before the handler runs, without echoing input', async (_, path, body, headers) => {
        const { app, seen } = harness();
        const response = await post(app, path, body, headers);
        expect(response.status).toBe(400);
        const text = await response.text();
        expect(JSON.parse(text)).toMatchObject({ status: 400, code: 'invalid-request' });
        expect(text).not.toContain('script');
        expect(text).not.toContain('isAdmin');
        expect(seen).toEqual([]);
    });

    it('refuses a body over the cap, declared or actual, with 413', async () => {
        const { app, seen } = harness();
        const big = JSON.stringify({ name: 'x'.repeat(300) });
        expect((await post(app, `/api/engines/${ENGINE}/name`, big)).status).toBe(413);
        const lying = await app.request(`/api/engines/${ENGINE}/name`, {
            method: 'POST',
            body: big,
            headers: { 'Content-Length': '10' },
        });
        expect(lying.status).toBe(413);
        const announced = await app.request(`/api/engines/${ENGINE}/name`, {
            method: 'POST',
            body: '{"name":"x"}',
            headers: { 'Content-Length': '1000000' },
        });
        expect(announced.status).toBe(413);
        expect(seen).toEqual([]);
    });

    it('stops reading a chunked body as soon as it passes the cap, and cancels the stream', async () => {
        const { app, seen } = harness();
        let pulled = 0;
        let cancelled = false;
        // Endless and without Content-Length: buffering it whole would never finish.
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                pulled++;
                controller.enqueue(new Uint8Array(100).fill(0x20));
            },
            cancel() {
                cancelled = true;
            },
        });
        const response = await app.request(`/api/engines/${ENGINE}/name`, {
            method: 'POST',
            body,
            duplex: 'half',
        } as RequestInit);
        expect(response.status).toBe(413);
        expect(cancelled).toBe(true);
        // 256-byte cap, 100-byte chunks: the third chunk crosses it; the stream may have queued one more.
        expect(pulled).toBeLessThanOrEqual(4);
        expect(seen).toEqual([]);
    });

    it('treats a missing body as invalid JSON', async () => {
        const { app, seen } = harness();
        expect((await app.request(`/api/engines/${ENGINE}/name`, { method: 'POST' })).status).toBe(400);
        expect(seen).toEqual([]);
    });

    it.each(['abc', '-1', '1e3', ''])('refuses a malformed Content-Length %j with 400', async (length) => {
        const { app, seen } = harness();
        const response = await app.request(`/api/engines/${ENGINE}/name`, {
            method: 'POST',
            body: '{"name":"x"}',
            headers: { 'Content-Length': length },
        });
        expect(response.status).toBe(400);
        expect(seen).toEqual([]);
    });

    it('applies the route’s rate limit before anything else and fails closed when the limiter cannot decide', async () => {
        const limited = harness({ limit: 'limited' });
        expect((await post(limited.app, `/api/engines/${ENGINE}/name`, '{"name":"x"}')).status).toBe(429);
        const broken = harness({ limit: 'unavailable' });
        const response = await post(broken.app, `/api/engines/${ENGINE}/name`, '{"name":"x"}');
        expect(response.status).toBe(429);
        expect(broken.logger.entries).toEqual([
            { level: 'error', event: 'rate-limit.unavailable', fields: { rule: 'public-read-ip' } },
        ]);
        expect(broken.seen).toEqual([]);
    });

    it('requires a valid session cookie on session routes', async () => {
        const { app } = harness({ session: session() });
        const none = await app.request('/api/me');
        expect(none.status).toBe(401);
        expect(none.headers.getSetCookie()[0]).toMatch(/^__Host-ptbk_session=; Max-Age=0/);
        expect((await app.request('/api/me', { headers: { Cookie: `__Host-ptbk_session=short` } })).status).toBe(401);
        const ok = await app.request('/api/me', { headers: { Cookie: `__Host-ptbk_session=${TOKEN}` } });
        expect(await ok.json()).toEqual({ userId: USER });
    });

    it('authorizes the permission on the actor’s own scope and hides what is not theirs as 404', async () => {
        const binder = createRouteBinder({
            authorizer: {
                can: (_, action) =>
                    action === 'account.read'
                        ? { kind: 'denied', reason: 'not-self' }
                        : action === 'org.read'
                          ? { kind: 'denied', reason: 'recovery-cooldown' }
                          : { kind: 'denied', reason: 'role' },
            },
            rateLimiter: { consume: () => Promise.resolve('allowed') },
            logger: createMemoryLogger(),
            resolveSession: () => Promise.resolve(session()),
            resolveTeamRole: () => Promise.resolve(null),
            authenticateRelay: () => Promise.resolve(null),
            routeTemplates: new WeakMap(),
            signatures: { 'stripe-signature': () => Promise.resolve({ kind: 'invalid' }) },
        });
        const router = new Hono();
        const handler: RouteHandler<RouteContract> = () => Promise.resolve({ kind: 'ok', body: {} });
        const routeFor = (path: `/api/${string}`, permission: string) =>
            ({ ...sessionRoute, path, permission, output: z.strictObject({}) }) as RouteContract;
        binder.bind(router, '/api', routeFor('/api/a', 'account.read'), handler);
        binder.bind(router, '/api', routeFor('/api/b', 'org.read'), handler);
        binder.bind(router, '/api', routeFor('/api/c', 'passkey.manage'), handler);
        const app = new Hono().route('/api', router);
        const cookie = { headers: { Cookie: `__Host-ptbk_session=${TOKEN}` } };
        expect(await (await app.request('/api/a', cookie)).json()).toMatchObject({ status: 404, code: 'not-found' });
        expect(await (await app.request('/api/b', cookie)).json()).toMatchObject({
            status: 403,
            code: 'recovery-cooldown',
        });
        expect(await (await app.request('/api/c', cookie)).json()).toMatchObject({ status: 403, code: 'forbidden' });
        expect(binder.routes.map((route) => route.path)).toEqual(['/api/a', '/api/b', '/api/c']);
    });

    it.each<[string, Partial<RouteContract>]>([
        ['a session route without permission', { auth: 'session', permission: null, rateLimit: null }],
        ['a session route with an unknown permission', { auth: 'session', permission: 'root', rateLimit: null }],
        ['a public route without rate limit', { auth: 'public', permission: null, rateLimit: null }],
        [
            'a public route with an email-keyed limit',
            { auth: 'public', permission: null, rateLimit: 'signup-start-email' },
        ],
        [
            'an unknown rate limit on a session route',
            { auth: 'session', permission: 'account.read', rateLimit: 'nope' },
        ],
        ['a body without a size cap', { input: { ...NO_INPUT, body: z.strictObject({}) } }],
        ['path parameters without a schema', { path: '/api/engines/:engineId' }],
        ['a path outside the mount', { path: '/v1/me' }],
        [
            'a signed route without a body schema',
            { auth: 'stripe-signature', permission: null, rateLimit: 'webhook-ip' },
        ],
        [
            'an engine-signed route without a body schema',
            { auth: 'engine-signature', permission: null, rateLimit: 'registration-ip' },
        ],
        ['a relay route without rate limit', { auth: 'relay-token', permission: null, rateLimit: null }],
        ['a relay route with a per-IP limit', { auth: 'relay-token', permission: null, rateLimit: 'public-read-ip' }],
        ['a public route with a per-relay limit', { auth: 'public', permission: null, rateLimit: 'registry-relay' }],
        [
            'an engine limit on a route without an :engineId',
            { auth: 'public', permission: null, rateLimit: 'public-read-ip', engineRateLimit: 'heartbeat-engine' },
        ],
        [
            'an engine limit that is not an -engine rule',
            {
                path: '/api/engines/:engineId',
                auth: 'public',
                permission: null,
                rateLimit: 'public-read-ip',
                engineRateLimit: 'heartbeat-ip',
                input: { ...NO_INPUT, params: z.strictObject({ engineId: z.string() }) },
            },
        ],
        [
            'a raw body outside an engine-signed route',
            {
                auth: 'public',
                permission: null,
                rateLimit: 'public-read-ip',
                input: { ...NO_INPUT, body: RAW_BODY, maxBodyBytes: 64 },
            },
        ],
        ['a redirect from a session route', { responseType: 'redirect' }],
        [
            'a redirect answering a POST',
            { method: 'POST', auth: 'public', permission: null, rateLimit: 'public-read-ip', responseType: 'redirect' },
        ],
        [
            'a signed route without rate limit',
            {
                auth: 'stripe-signature',
                permission: null,
                rateLimit: null,
                input: { ...signedRoute.input },
            },
        ],
    ])('refuses to mount %s', (_, change) => {
        const binder = harness().binder;
        const contract: RouteContract = { ...sessionRoute, ...change };
        expect(() => {
            binder.bind(new Hono(), '/api', contract, () => Promise.resolve({ kind: 'ok', body: {} }));
        }).toThrow(/refusing to mount/);
    });

    describe('redirect routes', () => {
        const redirectRoute = defineRoute({
            method: 'GET',
            path: '/api/go',
            auth: 'public',
            permission: null,
            rateLimit: 'public-read-ip',
            input: NO_INPUT,
            output: NO_CONTENT,
            responseType: 'redirect',
            errorCodes: [],
        });

        it('answers 303 to the handler’s location with its cookies, uncached and without a referrer', async () => {
            const binder = harness().binder;
            const router = new Hono();
            binder.bind(router, '/api', redirectRoute, () =>
                Promise.resolve({ kind: 'redirect', location: 'https://example.test/next', setCookies: ['a=1'] }),
            );
            const response = await new Hono().route('/api', router).request('/api/go');
            expect(response.status).toBe(303);
            expect(response.headers.get('location')).toBe('https://example.test/next');
            expect(response.headers.get('cache-control')).toBe('no-store');
            expect(response.headers.get('referrer-policy')).toBe('no-referrer');
            expect(response.headers.getSetCookie()).toEqual(['a=1']);
        });

        it('refuses to redirect from a route not declared as one', async () => {
            const binder = harness().binder;
            const router = new Hono();
            binder.bind(router, '/api', { ...redirectRoute, responseType: 'text' }, () =>
                Promise.resolve({ kind: 'redirect', location: 'https://example.test/next' }),
            );
            const app = new Hono().route('/api', router);
            app.onError(() => new Response(null, { status: 500 }));
            expect((await app.request('/api/go')).status).toBe(500);
        });
    });

    describe('signed routes', () => {
        const send = (app: Hono, body: string, headers: Record<string, string> = {}) =>
            app.request('/webhooks/test', { method: 'POST', body, headers });

        it('verifies the exact bytes before parsing, then hands the verified payload to the handler', async () => {
            const { app, verified, seen } = signedHarness();
            const raw = '{"id":"evt"}\n';
            const response = await send(app, raw, {
                'Stripe-Signature': 'good',
                Cookie: `__Host-ptbk_session=${TOKEN}`,
            });
            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({ id: 'evt' });
            expect(verified).toEqual([{ bytes: raw, signature: 'good' }]);
            expect(seen).toEqual([
                {
                    input: {
                        params: undefined,
                        query: undefined,
                        headers: { 'stripe-signature': 'good' },
                        body: { id: 'evt' },
                    },
                    session: null,
                },
            ]);
        });

        it('answers 400 invalid-signature without or with a bad signature, before the handler runs', async () => {
            const { app, seen } = signedHarness();
            for (const headers of [{}, { 'Stripe-Signature': 'forged' }]) {
                const response = await send(app, '{"id":"evt"}', headers);
                expect(response.status).toBe(400);
                expect(await response.json()).toMatchObject({ code: 'invalid-signature' });
            }
            expect(seen).toEqual([]);
        });

        it('never verifies a body over the cap, and rejects a verified payload its schema refuses', async () => {
            const big = signedHarness();
            expect((await send(big.app, 'x'.repeat(65), { 'Stripe-Signature': 'good' })).status).toBe(413);
            expect(big.verified).toEqual([]);
            const odd = signedHarness({ id: 'evt', extra: true });
            const response = await send(odd.app, '{}', { 'Stripe-Signature': 'good' });
            expect(await response.json()).toMatchObject({ status: 400, code: 'invalid-request' });
            expect(odd.seen).toEqual([]);
        });
    });

    describe('relay routes', () => {
        const relayRoute = defineRoute({
            method: 'GET',
            path: '/internal/things/:id',
            auth: 'relay-token',
            permission: null,
            rateLimit: 'registry-relay',
            input: { ...NO_INPUT, params: z.strictObject({ id: z.string().regex(/^[a-z]{1,8}$/) }) },
            output: z.strictObject({ relayId: z.string() }),
            errorCodes: [],
        });

        function relayHarness(limit: RateLimitOutcome = 'allowed') {
            const consumed: [string, string][] = [];
            const deferred: Promise<unknown>[] = [];
            const binder = createRouteBinder({
                authorizer: createAuthorizer({ clock: { nowMs: () => 0 }, policy: DASHBOARD_POLICY }),
                rateLimiter: {
                    consume: (rule, key) => {
                        consumed.push([rule, key]);
                        return Promise.resolve(limit);
                    },
                },
                logger: createMemoryLogger(),
                resolveSession: () => Promise.reject(new Error('relay routes never read a session')),
                resolveTeamRole: () => Promise.resolve(null),
                authenticateRelay: (authorization, defer) => {
                    defer(Promise.resolve('touched'));
                    return Promise.resolve(
                        authorization === 'Bearer good'
                            ? { tokenId: relayTokenIdSchema.parse('r'.repeat(26)), relayId: 'relay-1.ptbk.test' }
                            : null,
                    );
                },
                routeTemplates: new WeakMap(),
                signatures: { 'stripe-signature': () => Promise.resolve({ kind: 'invalid' }) },
            });
            const router = new Hono();
            binder.bind(router, '/internal', relayRoute, ({ relay }) =>
                Promise.resolve({ kind: 'ok', body: { relayId: relay.relayId } }),
            );
            const app = new Hono().route('/internal', router);
            const executionCtx = {
                waitUntil: (task: Promise<unknown>) => deferred.push(task),
                passThroughOnException: () => undefined,
                props: {},
            } as unknown as ExecutionContext;
            const get = (path: string, headers: Record<string, string> = {}) =>
                app.request(path, { headers }, undefined, executionCtx);
            return { get, consumed, deferred };
        }

        it('authenticates before anything else and counts the budget per relay', async () => {
            const { get, consumed, deferred } = relayHarness();
            const refused = await get('/internal/things/NOPE');
            expect(refused.status).toBe(401);
            expect(await refused.json()).toMatchObject({ code: 'unauthorized' });
            expect(consumed).toEqual([]);
            const malformed = await get('/internal/things/NOPE', { Authorization: 'Bearer good' });
            expect(malformed.status).toBe(400);
            const ok = await get('/internal/things/abc', { Authorization: 'Bearer good' });
            expect(await ok.json()).toEqual({ relayId: 'relay-1.ptbk.test' });
            expect(consumed).toEqual([
                ['registry-relay', 'relay-1.ptbk.test'],
                ['registry-relay', 'relay-1.ptbk.test'],
            ]);
            expect(deferred).toHaveLength(3);
        });

        it('answers 429 once the relay is over its budget, and when the limiter cannot decide', async () => {
            for (const outcome of ['limited', 'unavailable'] as const) {
                const response = await relayHarness(outcome).get('/internal/things/abc', {
                    Authorization: 'Bearer good',
                });
                expect(response.status).toBe(429);
            }
        });
    });

    describe('engine-signed raw-body routes', () => {
        const beatRoute = defineRoute({
            method: 'POST',
            path: '/v1/things/:engineId/beat',
            auth: 'engine-signature',
            permission: null,
            rateLimit: 'heartbeat-ip',
            engineRateLimit: 'heartbeat-engine',
            input: {
                params: z.strictObject({ engineId: z.string().regex(/^[a-z2-7]{26}$/) }),
                query: null,
                headers: z.strictObject({ 'ptbk-signature': z.string().max(8).optional().catch(undefined) }),
                body: RAW_BODY,
                maxBodyBytes: 16,
            },
            output: NO_CONTENT,
            errorCodes: ['stale-timestamp'],
        });

        function beatHarness(limits: Partial<Record<string, RateLimitOutcome>> = {}) {
            const consumed: [string, string][] = [];
            const seen: unknown[] = [];
            const binder = createRouteBinder({
                authorizer: createAuthorizer({ clock: { nowMs: () => 0 }, policy: DASHBOARD_POLICY }),
                rateLimiter: {
                    consume: (rule, key) => {
                        consumed.push([rule, key]);
                        return Promise.resolve(limits[rule] ?? 'allowed');
                    },
                },
                logger: createMemoryLogger(),
                resolveSession: () => Promise.reject(new Error('engine routes never read a session')),
                resolveTeamRole: () => Promise.resolve(null),
                authenticateRelay: () => Promise.reject(new Error('engine routes never read a relay key')),
                routeTemplates: new WeakMap(),
                signatures: { 'stripe-signature': () => Promise.resolve({ kind: 'invalid' }) },
            });
            const router = new Hono();
            binder.bind(router, '/v1', beatRoute, ({ input }) => {
                seen.push(input);
                return Promise.resolve(
                    input.body.length === 0
                        ? {
                              kind: 'problem',
                              status: 401,
                              code: 'stale-timestamp',
                              extensions: { serverTime: '2027-01-15T08:00:00.000Z' },
                          }
                        : { kind: 'ok', body: undefined, status: 204 },
                );
            });
            const app = new Hono().route('/v1', router);
            const send = (path: string, body: string, headers: Record<string, string> = {}) =>
                app.request(path, { method: 'POST', body, headers: { 'CF-Connecting-IP': '192.0.2.9', ...headers } });
            return { send, consumed, seen };
        }

        it('hands the handler the exact bytes, unparsed, and answers 204 without a body', async () => {
            const { send, seen } = beatHarness();
            const response = await send(`/v1/things/${ENGINE}/beat`, ' {not json', { 'Ptbk-Signature': 'sig' });
            expect(response.status).toBe(204);
            expect(await response.text()).toBe('');
            expect(seen).toEqual([
                {
                    params: { engineId: ENGINE },
                    query: undefined,
                    headers: { 'ptbk-signature': 'sig' },
                    body: new TextEncoder().encode(' {not json'),
                },
            ]);
        });

        it('treats a header its schema refuses as missing, leaving the verdict to the handler', async () => {
            const { send, seen } = beatHarness();
            await send(`/v1/things/${ENGINE}/beat`, 'x', { 'Ptbk-Signature': 'far-too-long' });
            expect(seen).toMatchObject([{ headers: {} }]);
        });

        it('adds a problem’s declared extension members', async () => {
            const response = await beatHarness().send(`/v1/things/${ENGINE}/beat`, '');
            expect(await response.json()).toEqual({
                type: 'about:blank',
                title: 'Unauthorized',
                status: 401,
                code: 'stale-timestamp',
                serverTime: '2027-01-15T08:00:00.000Z',
            });
        });

        it('limits per IP, then per engine ID as sent, before the cap and before any parsing', async () => {
            const perEngine = beatHarness({ 'heartbeat-engine': 'limited' });
            const limited = await perEngine.send('/v1/things/NOT-AN-ID/beat', 'x'.repeat(100));
            expect(limited.status).toBe(429);
            expect(perEngine.consumed).toEqual([
                ['heartbeat-ip', '192.0.2.9'],
                ['heartbeat-engine', 'NOT-AN-ID'],
            ]);
            const perIp = beatHarness({ 'heartbeat-ip': 'limited' });
            expect((await perIp.send(`/v1/things/${ENGINE}/beat`, 'x')).status).toBe(429);
            expect(perIp.consumed).toEqual([['heartbeat-ip', '192.0.2.9']]);
            const open = beatHarness();
            expect((await open.send(`/v1/things/${ENGINE}/beat`, 'x'.repeat(17))).status).toBe(413);
            expect((await open.send('/v1/things/NOT-AN-ID/beat', 'x')).status).toBe(400);
            expect(open.seen).toEqual([]);
        });
    });
});

describe('team-scoped routes', () => {
    const TEAM = 't'.repeat(26);
    const teamRoute = defineRoute({
        method: 'POST',
        path: '/api/teams/:teamId/members',
        auth: 'session',
        permission: 'team.members.manage',
        rateLimit: null,
        input: { ...NO_INPUT, params: z.strictObject({ teamId: z.string() }) },
        output: NO_CONTENT,
        errorCodes: [],
    });

    function teamHarness(teamRole: 'admin' | 'member' | null, overrides: Partial<Actor> = {}) {
        const asked: unknown[] = [];
        const binder = createRouteBinder({
            authorizer: createAuthorizer({ clock: { nowMs: () => 0 }, policy: DASHBOARD_POLICY }),
            rateLimiter: { consume: () => Promise.resolve('allowed') },
            logger: createMemoryLogger(),
            resolveSession: () => Promise.resolve(session({ orgRole: 'member', ...overrides })),
            resolveTeamRole: (...args) => {
                asked.push(args);
                return Promise.resolve(teamRole);
            },
            authenticateRelay: () => Promise.resolve(null),
            routeTemplates: new WeakMap(),
            signatures: { 'stripe-signature': () => Promise.resolve({ kind: 'invalid' }) },
        });
        const router = new Hono();
        binder.bind(router, '/api', teamRoute, () => Promise.resolve({ kind: 'ok', body: undefined, status: 204 }));
        const app = new Hono().route('/api', router);
        const call = (teamId = TEAM) =>
            app.request(`/api/teams/${teamId}/members`, {
                method: 'POST',
                headers: { Cookie: `__Host-ptbk_session=${TOKEN}` },
            });
        return { call, asked, binder };
    }

    it('asks for the actor’s role in the path’s team and lets a team admin through', async () => {
        const { call, asked } = teamHarness('admin');
        expect((await call()).status).toBe(204);
        expect(asked).toEqual([[ORG, TEAM, USER]]);
    });

    it('answers a team member with 403 and someone outside the team with 404', async () => {
        expect((await teamHarness('member').call()).status).toBe(403);
        expect((await teamHarness(null).call()).status).toBe(404);
    });

    it('lets an org admin through on a team they are not in', async () => {
        expect((await teamHarness(null, { orgRole: 'admin' }).call()).status).toBe(204);
    });

    it('answers a malformed team ID as one that does not exist', async () => {
        expect((await teamHarness('admin').call('not-a-team')).status).toBe(404);
    });

    it('refuses to mount a team permission on a path without :teamId', () => {
        const { binder } = teamHarness('admin');
        expect(() => {
            binder.bind(new Hono(), '/api', { ...teamRoute, path: '/api/members', input: NO_INPUT }, () =>
                Promise.resolve({ kind: 'ok', body: undefined, status: 204 }),
            );
        }).toThrow(/team permission without a :teamId parameter/);
    });
});
