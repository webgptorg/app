import type { Hono } from 'hono';

import type { FakeBillingState } from '../adapters/billing/fake-billing-provider';
import { createFakeClock, type FakeClock } from '../adapters/fake-clock';
import { createManualTimer, type ManualTimer } from './manual-timer';
import { createFakeEmailSender, type FakeEmailSender } from '../adapters/email/fake-email-sender';
import { createMemoryLogger, type MemoryLogger } from '../adapters/memory-logger';
import { createMemoryRateLimiter } from '../adapters/rate-limit/memory-rate-limiter';
import { cryptoRandom } from '../adapters/crypto-random';
import { createConfiguredEngineInstallReleaseSource } from '../adapters/registration/configured-engine-install-release-source';
import type { EngineInstallReleaseSource } from '../domain/registration/engine-install-release-source';
import type { EngineInstallRelease } from '../shared/engine-installation';
import { createSimpleWebAuthnRelyingParty } from '../adapters/webauthn/simple-webauthn-relying-party';
import { parseConfig, DEV_MEMBER_KEY, DEV_RATE_LIMIT_HMAC_KEY } from '../app/config';
import { authLinks, type DashboardDeps } from '../app/deps';
import { createHttpApp } from '../app/http/create-http-app';
import { rateLimitRules } from '../app/rate-limiter';
import type { AuthStore } from '../domain/auth/auth-store';
import { createAuthorizer, type PolicyTable } from '../domain/authz/authorizer';
import type { BillingStore } from '../domain/billing/billing-store';
import type { CustomHostnameStore } from '../domain/custom-hostnames/custom-hostname-store';
import type { PlatformEngineStore } from '../domain/engines/platform-engine-store';
import type { UnlinkNonceStore } from '../domain/engines/unlink-nonce-store';
import { createMemoryUnlinkNonceStore } from './memory-unlink-nonce-store';
import type { EngineStore } from '../domain/registration/engine-store';
import type { LinkCodeStore } from '../domain/registration/link-code-store';
import type { EngineHostnameStore } from '../domain/registry/engine-hostname-store';
import type { RegistryReader } from '../domain/registry/registry-reader';
import type { RelayTokenStore } from '../domain/registry/relay-token-store';
import { DASHBOARD_POLICY, type DashboardAction } from '../domain/authz/policy';
import type { RateLimiter } from '../domain/ports/rate-limiter';
import type { NotificationStore } from '../domain/notifications/notification-store';
import type { RecipientDirectory } from '../domain/notifications/recipient-directory';
import { createNotifications } from '../domain/notifications/notifications';
import { runNotificationDelivery, type DeliveryReport } from '../domain/notifications/deliver-notifications';
import { createHmacUnsubscribeTokens } from '../adapters/notifications/hmac-unsubscribe-tokens';
import { createFakeRecipientDirectory } from './fake-recipient-directory';
import { createMemoryNotificationStore } from './memory-notification-store';
import { createMemoryRecipientDirectory } from './memory-recipient-directory';
import type { HeartbeatTiming } from '../domain/status/engine-status';
import type { EngineStatusDirectory } from '../domain/status/engine-status-directory';
import type { HeartbeatEngineReader } from '../domain/status/heartbeat-engine-reader';
import type { RouteContract } from '../shared/api/contract';
import { syntheticWebhookSecret, TEST_OFF_PLAN, TEST_PLANS } from './billing-fixtures';
import { createFixedEntitlements } from '../domain/billing/entitlements';
import { ADVISORY_ORG_PLANS, createFixedOrgPlans, createSubscriptionOrgPlans } from '../domain/billing/org-plans';
import type { OrganizationDirectoryStore } from '../domain/admin/organization-directory';
import { createMemoryOrganizationDirectoryStore } from './memory-organization-directory-store';
import { createAdvisoryEntitlements } from '../domain/licensing/advisory-entitlements';
import type { WebsiteLicensingStore } from '../domain/licensing/website-licensing-store';
import { createFakeWebsite, FAKE_HANDOFF_URL, type FakeWebsite } from './fake-website';
import { createWebsiteIdentityExchange } from '../adapters/licensing/website-handoff-client';
import { createWebsiteLicenseHttpApi } from '../adapters/licensing/website-license-api';
import { syntheticLicenseSecret } from './licensing-fixtures';
import { createMemoryWebsiteLicensingStore } from './memory-website-licensing-store';
import { createPlanCatalogue, planCatalogueSchema } from '../domain/billing/plan-catalogue';
import { TEST_INSTALL_VARS } from './install-fixtures';
import { createSoftwareAuthenticator, type SoftwareAuthenticator } from './software-authenticator';
import { stripeSignatureHeader } from './stripe-signature';
import {
    createMemoryEngineStatuses,
    createMemoryHeartbeatEngineReader,
    type MemoryEngineStatuses,
} from './memory-engine-status';
import { createMemoryAuthStore, type MemoryAuthState } from './memory-auth-store';
import { createMemoryRegistrationStores, type MemoryRegistrationState } from './memory-registration-store';
import { createMemoryTeamStore, type MemoryTeamState } from './memory-team-store';
import type { TeamStore } from '../domain/teams/team-store';
import { memberKeySource } from '../domain/teams/member-key';
import { createFakeDnsResolver, type FakeDnsResolver } from './fake-dns-resolver';
import { createMemoryCustomHostnameStore, type MemoryCustomHostnameStore } from './memory-custom-hostname-store';
import { createMemoryRegistryReader, createMemoryRelayTokenStore } from './memory-registry-stores';
import { createMemoryRelayPresenceStore } from './memory-relay-presence-store';
import type { RelayPresenceStore } from '../domain/presence/relay-presence-store';
import { createTestBilling } from './test-billing';
import { createUsageRecorder } from '../domain/usage/usage-recorder';
import type { UsageStore } from '../domain/usage/usage-store';
import { createMemoryUsageStore, type MemoryUsageStore } from './memory-usage-store';
import { createMemoryMeteringStore, type MemoryMeteringStore } from './memory-metering-store';
import type { MeteringStore } from '../domain/metering/metering-store';
import {
    createMemoryDashboardMetrics,
    type MemoryDashboardMetrics,
} from '../adapters/monitoring/memory-dashboard-metrics';

export const ORIGIN = 'https://app.ptbk.test';
export const START_MS = 1_800_000_000_000;

export interface TestResponse {
    readonly status: number;
    readonly body: unknown;
    readonly setCookies: readonly string[];
    readonly headers: Headers;
}

/** A browser on the dashboard origin: keeps cookies like a real one and sends same-origin Fetch Metadata. */
export interface TestBrowser {
    readonly cookies: Map<string, string>;
    readonly authenticator: SoftwareAuthenticator;
    request(
        method: string,
        path: string,
        body?: unknown,
        headers?: Readonly<Record<string, string>>,
    ): Promise<TestResponse>;
}

export interface AuthHarness {
    readonly http: Hono;
    readonly routes: readonly RouteContract[];
    readonly clock: FakeClock;
    /** Deadlines pass only when a test calls `elapse`. */
    readonly timer: ManualTimer;
    readonly outbox: FakeEmailSender;
    readonly logger: MemoryLogger;
    /** Every counter the dashboard recorded (I-04). */
    readonly metrics: MemoryDashboardMetrics;
    readonly store: AuthStore;
    readonly deps: DashboardDeps;
    readonly billingStore: BillingStore;
    /** What the fake provider holds: customers, subscriptions, Checkout and portal sessions it was asked for. */
    readonly billingProvider: FakeBillingState;
    /** Generated per harness; the webhook route verifies with it. */
    readonly webhookSecret: string;
    /** In-memory custom hostnames; wired unless `customHostnames` was passed (the D1 store, in the workers project). */
    readonly engineHostnames: MemoryCustomHostnameStore;
    /** Every DNS check admins run goes here; unknown names answer `none`. */
    readonly dns: FakeDnsResolver;
    /** The engines' status objects, in process, with their alarms fired by hand. */
    readonly engineStatuses: MemoryEngineStatuses;
    readonly relayPresence: RelayPresenceStore;
    /** The usage events the routes and status objects recorded (ADR 0022). */
    readonly usage: MemoryUsageStore;
    /** The fake website the App talks to with billing `website`, and the store it links accounts in. */
    readonly website: FakeWebsite;
    readonly websiteLicensing: WebsiteLicensingStore;
    readonly notificationStore: NotificationStore;
    /** One run of the notification delivery job at the harness clock's time, into `outbox`. */
    deliverNotifications(): Promise<DeliveryReport>;
    /** Sends `body` exactly as given, for routes whose signature covers the raw bytes. */
    post(
        path: string,
        body: Uint8Array,
        headers?: Readonly<Record<string, string>>,
        options?: { readonly ip?: string },
    ): Promise<TestResponse>;
    /** Posts a Stripe webhook, signed with {@link webhookSecret} at the harness clock unless told otherwise. */
    webhook(
        payload: string,
        options?: { readonly signature?: string; readonly signedAtMs?: number; readonly secret?: string },
    ): Promise<TestResponse>;
    browser(options?: { readonly ip?: string; readonly authenticator?: SoftwareAuthenticator }): TestBrowser;
    /** Waits for everything handlers passed to `waitUntil`. */
    settle(): Promise<void>;
}

function matches(pattern: string, path: string): boolean {
    const want = pattern.split('/');
    const got = path.split('?')[0]?.split('/') ?? [];
    return want.length === got.length && want.every((part, index) => part.startsWith(':') || part === got[index]);
}

/** The real HTTP adapters, talking to the fake website, so the handoff and licence tests cover them too. */
function websitePorts(
    store: WebsiteLicensingStore,
    api: { readonly websiteOrigin: string; readonly secret: string; readonly fetch: typeof fetch },
) {
    return { store, licenses: createWebsiteLicenseHttpApi(api), identities: createWebsiteIdentityExchange(api) };
}

/** Outputs are strict schemas: a field the contract does not declare fails the test that caused it. */
function expectDeclaredOutput(routes: readonly RouteContract[], method: string, path: string, text: string): void {
    const route = routes.find((candidate) => candidate.method === method && matches(candidate.path, path));
    if (route === undefined) {
        throw new Error(`no route contract for ${method} ${path}`);
    }
    route.output.parse(text === '' ? undefined : JSON.parse(text));
}

export function createAuthHarness(options: {
    readonly store: AuthStore;
    readonly rateLimiter?: (clock: FakeClock) => RateLimiter;
    readonly email?: 'fake' | 'cloudflare';
    /**
     * `off` grants {@link TEST_OFF_PLAN} to everyone and mounts no billing route; the store is still there to inspect.
     * `website` mounts no billing route either; licences come from {@link AuthHarness.website}.
     */
    readonly billing?: 'fake' | 'off' | 'website';
    /** With billing `off`: the `BILLING_OFF_PLAN` JSON, {@link TEST_OFF_PLAN} by default. */
    readonly offPlan?: unknown;
    /** With billing `website`; an in-memory store by default (the D1 one in the workers project). */
    readonly websiteLicensing?: WebsiteLicensingStore;
    /** With billing `website`: `LICENSE_ENFORCEMENT`, unset (advisory) by default. */
    readonly licenseEnforcement?: 'advisory' | 'enforce';
    /** `ADAPTERS.licenses`: `website` reads licences with billing `off` too. */
    readonly licenses?: 'website' | 'off';
    /** Defaults to an in-memory store; the auth tests that use the default never touch billing. */
    readonly billingStore?: BillingStore;
    /** Default to in-memory stores whose organizations always exist. */
    readonly registration?: {
        readonly linkCodes: LinkCodeStore;
        readonly engines: EngineStore;
        readonly platformEngines: PlatformEngineStore;
    };
    /** In memory unless given (the D1 store, in the workers project). */
    readonly unlinkNonces?: UnlinkNonceStore;
    /** Default to in-memory ones; the registry reader then reads the registration stores' engines. */
    readonly relayTokens?: RelayTokenStore;
    readonly registry?: RegistryReader;
    /** Defaults to an in-memory store over the registration stores' engines and the auth store's audit log. */
    readonly customHostnames?: CustomHostnameStore & EngineHostnameStore;
    /** Defaults to a reader over the registration stores' engines. */
    readonly heartbeatEngines?: HeartbeatEngineReader;
    /**
     * Notification rows and who hears of what; default to memory over the in-memory accounts, teams and engines, or to
     * nobody when those are D1 (pass the D1 adapters then).
     */
    readonly notifications?: { readonly store: NotificationStore; readonly directory: RecipientDirectory };
    /** The `HEARTBEAT` var; the config's defaults otherwise. */
    readonly heartbeat?: Partial<HeartbeatTiming>;
    /** What the routes see of the status objects, e.g. to stall one; `engineStatuses` itself is unchanged. */
    readonly wrapEngineStatus?: (statuses: EngineStatusDirectory) => EngineStatusDirectory;
    /** Defaults to `DASHBOARD_POLICY`; a test narrows a rule to act as a role v0 does not have yet. */
    readonly policy?: PolicyTable<DashboardAction>;
    /** Defaults to an in-memory store. */
    readonly relayPresence?: RelayPresenceStore;
    /** Defaults to an in-memory store over the in-memory auth and registration state. */
    readonly teams?: TeamStore;
    /** The `RELAYS` var's relay IDs; one relay by default. */
    readonly relays?: readonly string[];
    /** Where usage events go instead of `usage`, e.g. a store that fails. */
    readonly usageStore?: Pick<UsageStore, 'insertEvents'>;
    /** The meters' store; by default one over the harness's in-memory stores. */
    readonly metering?: MeteringStore;
    readonly vpsProviders?: NonNullable<DashboardDeps['vpsProviders']>;
    /** The staff console's reads (D-44); in memory over the harness's own state unless given. */
    readonly organizationDirectory?: OrganizationDirectoryStore;
    readonly engineInstallation?: EngineInstallRelease;
    readonly installReleases?: EngineInstallReleaseSource;
}): AuthHarness {
    const clock = createFakeClock(START_MS);
    const timer = createManualTimer();
    const webhookSecret = syntheticWebhookSecret();
    const outbox = createFakeEmailSender();
    const logger = createMemoryLogger();
    const licenseSecret = syntheticLicenseSecret();
    const website = createFakeWebsite({ secret: licenseSecret, nowMs: () => clock.nowMs() });
    const authState = 'state' in options.store ? (options.store as { readonly state: MemoryAuthState }).state : null;
    const websiteLicensing =
        options.websiteLicensing ??
        createMemoryWebsiteLicensingStore(
            (userId) => authState?.users.get(userId)?.email ?? null,
            (orgId) =>
                (authState?.memberships ?? []).flatMap((membership) => {
                    const user = authState?.users.get(membership.userId);
                    return membership.orgId === orgId &&
                        membership.role === 'owner' &&
                        user !== undefined &&
                        user.emailVerifiedAt !== null
                        ? [user.email]
                        : [];
                }),
        );
    const config = parseConfig({
        ENVIRONMENT: 'dev',
        DASHBOARD_ORIGIN: ORIGIN,
        ENGINE_DOMAIN: 'engines.ptbk.test',
        RELAYS: (options.relays ?? ['relay-1.ptbk.test']).map((relayId) => ({ relayId, region: 'eu-central' })),
        ...TEST_INSTALL_VARS,
        ...(options.engineInstallation === undefined ? {} : { ENGINE_INSTALLATION: options.engineInstallation }),
        ADAPTERS: {
            email: options.email ?? 'fake',
            billing: options.billing ?? 'fake',
            rateLimit: 'memory',
            ...(options.licenses === undefined ? {} : { licenses: options.licenses }),
        },
        EMAIL_FROM: 'no-reply@ptbk.test',
        ABUSE_EMAIL: 'abuse@ptbk.test',
        RATE_LIMIT_HMAC_KEY: DEV_RATE_LIMIT_HMAC_KEY,
        MEMBER_KEY: DEV_MEMBER_KEY,
        ...(options.licenses === 'website' ? { PROMPTBOOK_APP_LICENSE_SECRET: licenseSecret } : {}),
        ...(options.billing === 'off'
            ? { BILLING_OFF_PLAN: options.offPlan ?? TEST_OFF_PLAN }
            : options.billing === 'website'
              ? {
                    WEBSITE_HANDOFF_URL: FAKE_HANDOFF_URL,
                    PROMPTBOOK_APP_LICENSE_SECRET: licenseSecret,
                    ...(options.licenseEnforcement === undefined
                        ? {}
                        : { LICENSE_ENFORCEMENT: options.licenseEnforcement }),
                }
              : { BILLING_PLANS: TEST_PLANS, STRIPE_WEBHOOK_SECRET: webhookSecret }),
        ...(options.heartbeat === undefined ? {} : { HEARTBEAT: options.heartbeat }),
    });
    const catalogue = createPlanCatalogue(planCatalogueSchema.parse(TEST_PLANS));
    const testBilling = createTestBilling({
        clock,
        catalogue,
        dashboardOrigin: ORIGIN,
        logger,
        webhookSecret,
        ...(options.billingStore === undefined ? {} : { store: options.billingStore }),
    });
    const registration =
        options.registration ??
        createMemoryRegistrationStores({ orgExists: () => true, adminAudit: options.store.adminAudit });
    const teams =
        options.teams ??
        createMemoryTeamStore({
            auth:
                'state' in options.store
                    ? (options.store as { readonly state: MemoryAuthState }).state
                    : createMemoryAuthStore().state,
            registration:
                'state' in registration
                    ? (registration as { readonly state: MemoryRegistrationState }).state
                    : createMemoryRegistrationStores({ orgExists: () => true }).state,
        });
    const engineHostnames = createMemoryCustomHostnameStore({
        engines: registration.engines,
        auditLog: options.store.adminAudit,
    });
    const dns = createFakeDnsResolver();
    const customHostnames = options.customHostnames ?? engineHostnames;
    const heartbeatEngines = options.heartbeatEngines ?? createMemoryHeartbeatEngineReader(registration.engines);
    const usage = createMemoryUsageStore();
    const usageRecorder = createUsageRecorder({
        store: options.usageStore ?? usage,
        clock,
        random: cryptoRandom,
        logger,
    });
    const teamState = 'state' in teams ? (teams as { readonly state: MemoryTeamState }).state : null;
    const registrationState =
        'state' in registration ? (registration as { readonly state: MemoryRegistrationState }).state : null;
    const notificationStore = options.notifications?.store ?? createMemoryNotificationStore();
    const directory =
        options.notifications?.directory ??
        (authState !== null && teamState !== null && registrationState !== null
            ? createMemoryRecipientDirectory({ auth: authState, teams: teamState, registration: registrationState })
            : createFakeRecipientDirectory());
    const notifications = createNotifications({ store: notificationStore, directory, clock, random: cryptoRandom });
    const unsubscribeTokens = createHmacUnsubscribeTokens(config.rateLimitHmacKey);
    const engineStatuses = createMemoryEngineStatuses({
        clock,
        logger,
        usage: usageRecorder,
        timing: config.heartbeat,
        heartbeatEngines,
        notifications,
    });
    const metering = options.metering ?? harnessMeteringStore(options.store, registration, teams, usage);
    const metrics = createMemoryDashboardMetrics(clock);
    const relayPresence = options.relayPresence ?? createMemoryRelayPresenceStore();
    const deps: DashboardDeps = {
        config,
        ...(options.vpsProviders ? { vpsProviders: options.vpsProviders } : {}),
        installReleases: options.installReleases ?? createConfiguredEngineInstallReleaseSource(),
        clock,
        random: cryptoRandom,
        timer,
        logger,
        metrics,
        authorizer: createAuthorizer({ clock, policy: options.policy ?? DASHBOARD_POLICY }),
        store: options.store,
        relyingParty: createSimpleWebAuthnRelyingParty({ origin: ORIGIN, rpName: 'Promptbook' }),
        email: outbox,
        rateLimiter: options.rateLimiter?.(clock) ?? createMemoryRateLimiter(clock, rateLimitRules(config)),
        links: authLinks(ORIGIN),
        devOutbox: options.email === 'cloudflare' ? null : outbox,
        ...(config.billing.adapter === 'off'
            ? {
                  billing: null,
                  entitlements: createFixedEntitlements(config.billing.grant),
                  orgPlans: createFixedOrgPlans(config.billing.grant),
              }
            : config.billing.adapter === 'website'
              ? { billing: null, entitlements: createAdvisoryEntitlements(), orgPlans: ADVISORY_ORG_PLANS }
              : {
                    billing: testBilling.billing,
                    entitlements: testBilling.entitlements,
                    orgPlans: createSubscriptionOrgPlans({ store: testBilling.store, catalogue }),
                }),
        licensing:
            config.licenses === null
                ? null
                : websitePorts(websiteLicensing, {
                      websiteOrigin: config.licenses.websiteOrigin,
                      secret: config.licenses.secret,
                      fetch: website.fetch,
                  }),
        linkCodes: registration.linkCodes,
        engines: registration.engines,
        teams,
        memberKey: memberKeySource(config.memberKeySeed),
        platformEngines: registration.platformEngines,
        unlinkNonces: options.unlinkNonces ?? createMemoryUnlinkNonceStore(),
        relayTokens: options.relayTokens ?? createMemoryRelayTokenStore(),
        registry: options.registry ?? createMemoryRegistryReader(registration.engines),
        engineHostnames: customHostnames,
        customHostnames,
        dns,
        heartbeatEngines,
        engineStatus: options.wrapEngineStatus?.(engineStatuses) ?? engineStatuses,
        relayPresence,
        usage: usageRecorder,
        metering,
        organizationDirectory:
            options.organizationDirectory ??
            createMemoryOrganizationDirectoryStore({
                orgs: () => authState?.orgs.values() ?? [],
                users: () => authState?.users.values() ?? [],
                memberships: () => authState?.memberships ?? [],
                activeDays: () => [
                    ...[...usage.state.engineDays.values()].map(({ orgId, day }) => ({ orgId, day })),
                    ...[...usage.state.people].map((key) => {
                        const [day = '', orgId = ''] = key.split('|');
                        return { orgId, day };
                    }),
                ],
                meterDays: () => ('days' in metering ? (metering as MemoryMeteringStore).days.values() : []),
            }),
        notifications,
        recipients: directory,
        notificationStore,
        unsubscribeTokens,
    };
    const { app: http, routes } = createHttpApp({
        ...deps,
        assets: { fetch: () => Promise.resolve(new Response('<!doctype html>')) } as unknown as Fetcher,
        viteDevServer: false,
    });
    const pending: Promise<unknown>[] = [];
    const executionCtx = {
        waitUntil: (task: Promise<unknown>) => {
            pending.push(task);
        },
        passThroughOnException: () => undefined,
        props: {},
    } as unknown as ExecutionContext;

    async function settle(): Promise<void> {
        while (pending.length > 0) {
            await Promise.all(pending.splice(0));
        }
    }

    return {
        http,
        routes,
        clock,
        timer,
        outbox,
        logger,
        metrics,
        store: options.store,
        deps,
        billingStore: testBilling.store,
        billingProvider: testBilling.provider,
        webhookSecret,
        engineHostnames,
        dns,
        engineStatuses,
        relayPresence,
        usage,
        website,
        websiteLicensing,
        notificationStore,
        deliverNotifications: () =>
            runNotificationDelivery(
                {
                    store: notificationStore,
                    directory,
                    email: outbox,
                    tokens: unsubscribeTokens,
                    logger,
                    dashboardOrigin: ORIGIN,
                },
                clock.nowMs(),
                new AbortController().signal,
            ),
        settle,
        async post(path, body, headers = {}, postOptions = {}) {
            const response = await http.request(
                `${ORIGIN}${path}`,
                {
                    method: 'POST',
                    headers: { 'CF-Connecting-IP': postOptions.ip ?? '198.51.100.20', ...headers },
                    body,
                },
                undefined,
                executionCtx,
            );
            const text = await response.text();
            await settle();
            if (response.ok) {
                expectDeclaredOutput(routes, 'POST', path, text);
            }
            return {
                status: response.status,
                body: text === '' ? null : (JSON.parse(text) as unknown),
                setCookies: [],
                headers: response.headers,
            };
        },
        async webhook(payload, webhookOptions = {}) {
            const signature =
                webhookOptions.signature ??
                (await stripeSignatureHeader(
                    payload,
                    webhookOptions.secret ?? webhookSecret,
                    webhookOptions.signedAtMs ?? clock.nowMs(),
                ));
            const response = await http.request(
                `${ORIGIN}/webhooks/stripe`,
                {
                    method: 'POST',
                    headers: { 'Stripe-Signature': signature, 'Content-Type': 'application/json' },
                    body: payload,
                },
                undefined,
                executionCtx,
            );
            const text = await response.text();
            if (response.ok) {
                expectDeclaredOutput(routes, 'POST', '/webhooks/stripe', text);
            }
            return {
                status: response.status,
                body: text === '' ? null : (JSON.parse(text) as unknown),
                setCookies: [],
                headers: response.headers,
            };
        },
        browser(browserOptions = {}) {
            const cookies = new Map<string, string>();
            return {
                cookies,
                authenticator: browserOptions.authenticator ?? createSoftwareAuthenticator({ origin: ORIGIN }),
                async request(method, path, body, headers = {}) {
                    const cookieHeader = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
                    const response = await http.request(
                        `${ORIGIN}${path}`,
                        {
                            method,
                            headers: {
                                'Sec-Fetch-Site': 'same-origin',
                                'CF-Connecting-IP': browserOptions.ip ?? '192.0.2.1',
                                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
                                ...(cookieHeader === '' ? {} : { Cookie: cookieHeader }),
                                ...headers,
                            },
                            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                        },
                        undefined,
                        executionCtx,
                    );
                    const setCookies = response.headers.getSetCookie();
                    for (const cookie of setCookies) {
                        const [pair = '', ...attributes] = cookie.split('; ');
                        const separator = pair.indexOf('=');
                        const name = pair.slice(0, separator);
                        const value = pair.slice(separator + 1);
                        if (attributes.includes('Max-Age=0')) {
                            cookies.delete(name);
                        } else {
                            cookies.set(name, value);
                        }
                    }
                    const text = await response.text();
                    await settle();
                    if (response.ok) {
                        expectDeclaredOutput(routes, method, path, text);
                    }
                    return {
                        status: response.status,
                        body: text === '' ? null : (JSON.parse(text) as unknown),
                        setCookies,
                        headers: response.headers,
                    };
                },
            };
        },
    };
}

/** Meters over the harness's own in-memory stores, as the D1 tables share one database. */
function harnessMeteringStore(
    auth: AuthStore,
    registration: object,
    teams: TeamStore,
    usage: MemoryUsageStore,
): MemoryMeteringStore {
    const registrationState =
        'state' in registration ? (registration as { readonly state: MemoryRegistrationState }).state : null;
    // Empty meters would let every project limit through unnoticed.
    if (registrationState === null) {
        throw new Error('registration stores kept elsewhere need a `metering` store over the same data');
    }
    const authState = 'state' in auth ? (auth as { readonly state: MemoryAuthState }).state : null;
    const teamState = 'state' in teams ? (teams as { readonly state: MemoryTeamState }).state : null;
    return createMemoryMeteringStore({
        engines: () =>
            [...registrationState.engines.values()].map((engine) => ({
                ...engine,
                teamId: teamState?.engineTeams.get(engine.engineId) ?? null,
            })),
        teams: () => teamState?.teams.values() ?? [],
        teamMembers: () => teamState?.members ?? [],
        memberships: () => authState?.memberships ?? [],
        engineDays: () => usage.state.engineDays.values(),
    });
}
