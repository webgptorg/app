import { MutationCache, QueryCache, QueryClient, queryOptions, useQuery } from '@tanstack/react-query';

import type { RouteContract, RouteResponse } from '../../shared/api/contract';
import type { CommonProblemCode } from '../../shared/api/problem';
import { apiRoutes } from '../../shared/api/routes';
import type { SessionView } from '../../shared/api/routes';
import type { AdminOrganizationListQuery } from '../../shared/api/admin-organizations';
import type { ApiClient, ApiOutcome } from './api-client';
import { useApiClient } from './api-client-context';

export type ApiFailure = Exclude<ApiOutcome<RouteContract>, { kind: 'ok' }>;

/** Thrown from query and mutation functions so TanStack Query and route error boundaries see every non-ok outcome. */
export class ApiError extends Error {
    readonly outcome: ApiFailure;

    constructor(outcome: ApiFailure) {
        super(`API call failed: ${outcome.kind}`);
        this.name = 'ApiError';
        this.outcome = outcome;
    }
}

export function dataOrThrow<C extends RouteContract>(outcome: ApiOutcome<C>): RouteResponse<C> {
    if (outcome.kind === 'ok') {
        return outcome.data;
    }
    throw new ApiError(outcome);
}

/** The problem code of a failed call, or `null` for anything that is not a declared problem. */
export function problemCode(error: unknown): string | null {
    return error instanceof ApiError && error.outcome.kind === 'problem' ? error.outcome.code : null;
}

export function hasProblem(error: unknown, code: CommonProblemCode): boolean {
    return problemCode(error) === code;
}

const MAX_QUERY_RETRIES = 2;

/** No retry on 4xx or contract breaches (they would fail the same way); at most two on network errors and 5xx. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
    if (failureCount >= MAX_QUERY_RETRIES || !(error instanceof ApiError)) {
        return false;
    }
    const { outcome } = error;
    switch (outcome.kind) {
        case 'network-error':
            return true;
        case 'problem':
        case 'invalid-response':
            return outcome.status >= 500;
    }
}

export const queryKeys = {
    environment: ['environment'] as const,
    session: ['session'] as const,
    passkeys: ['passkeys'] as const,
    sessions: ['sessions'] as const,
    billing: ['billing'] as const,
    license: ['license'] as const,
    websitePending: ['website-access', 'pending'] as const,
    adminBilling: ['admin', 'billing'] as const,
    adminOrganizations: (query: AdminOrganizationListQuery) => ['admin', 'organizations', query] as const,
    adminOrganization: (orgId: string) => ['admin', 'organization', orgId] as const,
    engines: ['engines'] as const,
    engine: (engineId: string) => ['engines', engineId] as const,
    devEmails: ['dev', 'emails'] as const,
    abuseContact: ['abuse-contact'] as const,
    installGuide: ['install-guide'] as const,
    adminEngine: (engineId: string) => ['admin', 'engines', engineId] as const,
    notifications: ['notifications'] as const,
    notificationPreferences: ['notification-preferences'] as const,
};

/** A 401 on any signed-in call means the session ended elsewhere (expired, revoked, signed out everywhere). */
export function createAppQueryClient(deps: { readonly onUnauthenticated: () => void }): QueryClient {
    const onError = (error: unknown): void => {
        if (hasProblem(error, 'unauthorized')) {
            deps.onUnauthenticated();
        }
    };
    return new QueryClient({
        queryCache: new QueryCache({ onError }),
        mutationCache: new MutationCache({ onError }),
        defaultOptions: { queries: { retry: shouldRetryQuery } },
    });
}

export function environmentQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.environment,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.getEnvironment, {}, signal)),
        staleTime: Infinity,
    });
}

/** The fake email adapter's outbox (dev only); a `not-found` problem means the dashboard runs another adapter. */
export function devEmailsQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.devEmails,
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(apiRoutes.devEmails, { query: {} }, signal)).emails,
    });
}

/** Where to report abuse (I-05); configuration, so it does not change while the page is open. */
export function abuseContactQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.abuseContact,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.getAbuseContact, {}, signal)).email,
        staleTime: Infinity,
    });
}

/** The public install guide (D-11's `INSTALL_GUIDE_URL`); configuration, so it does not change while the page is open. */
export function installGuideQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.installGuide,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.getInstallGuide, {}, signal)).url,
        staleTime: Infinity,
    });
}

/** Any organization's engine, for platform admins (I-05). */
export function adminEngineQuery(client: ApiClient, engineId: string) {
    return queryOptions({
        queryKey: queryKeys.adminEngine(engineId),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(apiRoutes.adminGetEngine, { params: { engineId } }, signal)).engine,
    });
}

export function useEnvironment() {
    return useQuery(environmentQuery(useApiClient()));
}

const SESSION_STALE_MS = 30_000;

/** The signed-in session, or `null` when there is none: signed out is an answer here, not an error. */
export function sessionQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.session,
        queryFn: async ({ signal }): Promise<SessionView | null> => {
            const outcome = await client.call(apiRoutes.getSession, {}, signal);
            if (outcome.kind === 'problem' && outcome.code === 'unauthorized') {
                return null;
            }
            return dataOrThrow(outcome);
        },
        staleTime: SESSION_STALE_MS,
    });
}

export function passkeysQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.passkeys,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.listPasskeys, {}, signal)).passkeys,
    });
}

export function sessionsQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.sessions,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.listSessions, {}, signal)).sessions,
    });
}

/** The active org's billing state, entitlements and the plans Checkout offers. */
export function billingQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.billing,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.getBilling, {}, signal)),
    });
}

/** Server-side it may wait up to 5 s for the website, so it is its own query and never holds a screen up. */
export function licenseQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.license,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.getLicense, {}, signal)),
        // The header asks on every page; the server holds the website's answer far longer than this anyway.
        staleTime: 60_000,
    });
}

/** Null when this browser holds no pending website identity (404). */
export function websitePendingQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.websitePending,
        queryFn: async ({ signal }) => {
            const outcome = await client.call(apiRoutes.websiteAccessPending, {}, signal);
            return outcome.kind === 'problem' && outcome.code === 'not-found' ? null : dataOrThrow(outcome);
        },
        retry: false,
    });
}

export function adminBillingQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.adminBilling,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.adminBilling, {}, signal)).organizations,
    });
}

/** D-44's staff console: one page of organizations, computed by the server for the search, filter and sort. */
export function adminOrganizationsQuery(client: ApiClient, query: AdminOrganizationListQuery) {
    return queryOptions({
        queryKey: queryKeys.adminOrganizations(query),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(apiRoutes.adminListOrganizations, { query }, signal)),
    });
}

export function adminOrganizationQuery(client: ApiClient, orgId: string) {
    return queryOptions({
        queryKey: queryKeys.adminOrganization(orgId),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(apiRoutes.adminGetOrganization, { params: { orgId } }, signal)),
    });
}

/** Engine status comes from heartbeats every minute; the list follows while it is on screen, never in the background. */
export const ENGINE_REFETCH_MS = 60_000;

/** The active organization's engines with their live status (D-06). */
export function enginesQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.engines,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.listEngines, {}, signal)).engines,
        refetchInterval: ENGINE_REFETCH_MS,
        refetchIntervalInBackground: false,
        refetchOnWindowFocus: true,
    });
}

export function engineQuery(client: ApiClient, engineId: string) {
    return queryOptions({
        queryKey: queryKeys.engine(engineId),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(apiRoutes.getEngine, { params: { engineId } }, signal)).engine,
        refetchInterval: ENGINE_REFETCH_MS,
        refetchIntervalInBackground: false,
        refetchOnWindowFocus: true,
    });
}
