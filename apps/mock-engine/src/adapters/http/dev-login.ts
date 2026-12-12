import type { Member } from '@ptbk/engine-api';
import { MemberId, SIGN_IN_PATH, SIGN_OUT_PATH, STEP_UP_PATH } from '@ptbk/engine-api';
import { GATEWAY_ASSET_PATH, isSafeNextPath } from '@ptbk/gateway-pages';
import { z } from 'zod';

import type { SessionStore } from '../../domain/gateway/sessions';
import { clearedSessionCookie, clientInfo, sessionCookie } from './gateway-middleware';
import type { Route } from './route';
import { defineHttpRoute } from './route';
import { SIGN_IN_PAGE_QUERY, STEP_UP_PAGE_QUERY } from './passkey-routes';
import { problemResponse } from './route-handler';

export interface GatewayRouteDeps {
    readonly sessions: SessionStore;
    /** Members as the engine lists them now, for the dev sign-in page. */
    readonly members: () => readonly Member[];
    /** `MOCK_DEV_LOGIN=enabled`: anyone who reaches the page can sign in as any member. Never in production. */
    readonly devLogin: boolean;
    /** The passkey pages serve `SIGN_IN_PATH` without dev login; this placeholder only stands in when they are absent. */
    readonly passkeyPages?: boolean;
}

const NO_QUERY = z.strictObject({});
const NEXT = z.string().max(2048);
/** Room for a `next` of 2048 characters, percent-encoded. */
const FORM_MAX_BYTES = 8 * 1024;
const ROLE_ORDER = ['owner', 'admin', 'member', 'viewer'] as const;

function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);
}

/**
 * No inline script or style: the page renders under the engine's CSP like everything else here. Its forms post as
 * navigations, for which browsers send `Origin: null` under the engine's `Referrer-Policy: no-referrer`, and the
 * gateway refuses a mutation without its own origin. The meta element relaxes only this document's policy, to
 * `same-origin`, so the headers stay the engine's own and no referrer ever leaves the origin.
 */
function page(title: string, body: string): Response {
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="referrer" content="same-origin">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Promptbook mock engine</title>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${body}
</body>
</html>
`;
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function stepUpAction(query: z.output<typeof STEP_UP_PAGE_QUERY>): string {
    const search = new URLSearchParams(
        Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined),
    ).toString();
    return search === '' ? STEP_UP_PATH : `${STEP_UP_PATH}?${search}`;
}

/** `gateway.js` on a `step-up-confirmed` page signals the opener with the nonce from the address, then closes. */
function popupConfirmedPage(): Response {
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Confirmed · Promptbook mock engine</title>
<script type="module" src="${GATEWAY_ASSET_PATH}gateway.js"></script>
</head>
<body data-page="step-up-confirmed">
<section data-state="confirmed"><h1 tabindex="-1">Confirmed</h1><p>You can close this window.</p></section>
</body>
</html>
`;
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function redirect(location: string, cookie?: string): Response {
    const headers = new Headers({ Location: location });
    // Keep the redirect's wire headers stable across Node adapter versions, even with an empty body.
    headers.set('Content-Type', 'text/plain; charset=UTF-8');
    if (cookie !== undefined) headers.set('Set-Cookie', cookie);
    return new Response(null, { status: 303, headers });
}

// It goes into `Location` as is, which takes no character above ASCII; the gateway's own `next` is always encoded.
const safeNext = (next: string | undefined): string | null =>
    next !== undefined && isSafeNextPath(next) && /^[\x20-\x7e]*$/.test(next) ? next : null;

function signInPage(members: readonly Member[], next: string | null): Response {
    const nextInput = next === null ? '' : `\n<input type="hidden" name="next" value="${escapeHtml(next)}">`;
    const active = members
        .filter(({ status }) => status === 'active')
        .sort(
            (a, b) =>
                ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.displayName.localeCompare(b.displayName),
        );
    const items = active
        .map(
            (member) => `<li><form method="post" action="${SIGN_IN_PATH}">
<input type="hidden" name="memberId" value="${escapeHtml(member.id)}">${nextInput}
<button type="submit">${escapeHtml(member.displayName)}</button> <span>${escapeHtml(member.role)}</span>
</form></li>`,
        )
        .join('\n');
    return page(
        'Sign in',
        `<p>Development sign-in: choose a member. The real engine signs in with a passkey.</p>\n<ul>\n${items}\n</ul>`,
    );
}

/**
 * The gateway's own pages, standing in for the engine's passkey sign-in and step-up ceremonies (which the mock does
 * not implement). Sign-out always exists; the forms that create or refresh sessions exist only with dev login.
 */
export function createGatewayRoutes(deps: GatewayRouteDeps): readonly Route[] {
    const routes: Route[] = [
        defineHttpRoute({
            transport: 'http',
            method: 'POST',
            path: SIGN_OUT_PATH,
            auth: 'session',
            permission: null,
            rateLimit: 'gateway-ip',
            params: null,
            query: NO_QUERY,
            headers: null,
            body: null,
            handle: ({ actor }) => {
                deps.sessions.signOut(actor.sessionId);
                return redirect(SIGN_IN_PATH, clearedSessionCookie());
            },
        }),
    ];
    if (!deps.devLogin && deps.passkeyPages === true) return routes;
    routes.push(
        defineHttpRoute({
            transport: 'http',
            method: 'GET',
            path: SIGN_IN_PATH,
            auth: 'public',
            permission: null,
            rateLimit: 'gateway-ip',
            params: null,
            query: SIGN_IN_PAGE_QUERY,
            headers: null,
            body: null,
            handle: ({ query }) =>
                deps.devLogin
                    ? signInPage(deps.members(), safeNext(query.next))
                    : page(
                          'Sign in',
                          '<p>Development sign-in is disabled. Sessions come from the control listener.</p>',
                      ),
        }),
    );
    if (!deps.devLogin) return routes;
    routes.push(
        defineHttpRoute({
            transport: 'http',
            method: 'POST',
            path: SIGN_IN_PATH,
            auth: 'public',
            permission: null,
            rateLimit: 'gateway-ip',
            params: null,
            query: NO_QUERY,
            headers: z.strictObject({ 'user-agent': z.string().max(4096).optional() }),
            body: {
                kind: 'form',
                schema: z.strictObject({ memberId: MemberId, next: NEXT.optional() }),
                maxBytes: FORM_MAX_BYTES,
            },
            handle: ({ body, headers, clientIp }) => {
                const member = deps.members().find(({ id, status }) => id === body.memberId && status === 'active');
                if (member === undefined) {
                    return problemResponse({
                        code: 'validation-failed',
                        extras: { errors: [{ path: 'body.memberId', message: 'No such active member.' }] },
                    });
                }
                const signedIn = deps.sessions.signIn({
                    memberId: member.id,
                    permissions: null,
                    client: clientInfo({ clientIp, header: (name) => (headers as Record<string, string>)[name] }),
                });
                return redirect(safeNext(body.next) ?? '/', sessionCookie(signedIn.token));
            },
        }),
        defineHttpRoute({
            transport: 'http',
            method: 'GET',
            path: STEP_UP_PATH,
            auth: 'session',
            permission: null,
            rateLimit: 'gateway-ip',
            params: null,
            query: STEP_UP_PAGE_QUERY,
            headers: null,
            body: null,
            handle: ({ query }) =>
                page(
                    'Confirm it is you',
                    `<p>Development step-up: the real engine asks for a fresh passkey assertion here.</p>
<form method="post" action="${escapeHtml(stepUpAction(query))}"><button type="submit">Confirm</button></form>`,
                ),
        }),
        defineHttpRoute({
            transport: 'http',
            method: 'POST',
            path: STEP_UP_PATH,
            auth: 'session',
            permission: null,
            rateLimit: 'gateway-ip',
            params: null,
            query: STEP_UP_PAGE_QUERY,
            headers: null,
            body: null,
            handle: ({ actor, query }) => {
                deps.sessions.confirmStepUp(actor.sessionId);
                // In a popup the gateway's script tells the opener and closes the window, as the passkey page does.
                if (query.mode === 'popup' && query.nonce !== undefined) return popupConfirmedPage();
                return redirect(safeNext(query.returnTo) ?? '/');
            },
        }),
    );
    return routes;
}
