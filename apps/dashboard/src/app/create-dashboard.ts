import { digitalOceanClient } from '../adapters/registration/digitalocean-client';
import { createD1VpsClientStore } from '../adapters/db/d1-vps-client-store';
import { VPS_CALLBACK } from '../shared/vps';
import { digitalOceanProvider } from '../adapters/registration/digitalocean';
import type { Hono } from 'hono';

import { createFakeBillingProvider } from '../adapters/billing/fake-billing-provider';
import { createStripeApi, createStripeBillingProvider } from '../adapters/billing/stripe-billing-provider';
import { createStripeWebhookVerifier, rejectAllWebhooks } from '../adapters/billing/stripe-webhook-verifier';
import { createConsoleLogger } from '../adapters/console-logger';
import { cryptoRandom } from '../adapters/crypto-random';
import { createConfiguredEngineInstallReleaseSource } from '../adapters/registration/configured-engine-install-release-source';
import { createFetchEngineInstallReleaseSource } from '../adapters/registration/fetch-engine-install-release-source';
import { createDohDnsResolver } from '../adapters/dns/doh-dns-resolver';
import { createCloudflareEmailSender } from '../adapters/email/cloudflare-email-sender';
import { createMeteredEmailSender } from '../adapters/email/metered-email-sender';
import { createAnalyticsEngineMetrics } from '../adapters/monitoring/analytics-engine-metrics';
import { createDatabase } from '../adapters/db/client';
import { createD1AuthStore } from '../adapters/db/d1-auth-store';
import { createD1BillingStore } from '../adapters/db/d1-billing-store';
import { createD1CustomHostnameStore } from '../adapters/db/d1-custom-hostname-store';
import {
    createD1EngineStore,
    createD1LinkCodeStore,
    createD1PlatformEngineStore,
} from '../adapters/db/d1-registration-store';
import { createD1MeteringStore } from '../adapters/db/d1-metering-store';
import { createD1OrganizationDirectoryStore } from '../adapters/db/d1-organization-directory-store';
import { createD1NotificationStore } from '../adapters/db/d1-notification-store';
import { createD1UnlinkNonceStore } from '../adapters/db/d1-unlink-nonce-store';
import { createD1RecipientDirectory } from '../adapters/db/d1-recipient-directory';
import { createD1UsageStore } from '../adapters/db/d1-usage-store';
import { createHmacUnsubscribeTokens } from '../adapters/notifications/hmac-unsubscribe-tokens';
import { createD1RelayPresenceStore } from '../adapters/db/d1-relay-presence-store';
import { createD1TeamStore } from '../adapters/db/d1-team-store';
import { createD1WebsiteLicensingStore } from '../adapters/db/d1-website-licensing-store';
import { createWebsiteIdentityExchange } from '../adapters/licensing/website-handoff-client';
import { createWebsiteLicenseHttpApi } from '../adapters/licensing/website-license-api';
import { memberKeySource } from '../domain/teams/member-key';
import { createD1RegistryReader, createD1RelayTokenStore } from '../adapters/db/d1-registry-store';
import { createD1HeartbeatEngineReader } from '../adapters/db/d1-status-store';
import { createMemoryRateLimiter } from '../adapters/rate-limit/memory-rate-limiter';
import { createDurableObjectEngineStatus } from '../adapters/status/durable-object-engine-status';
import { systemClock } from '../adapters/system-clock';
import { systemTimer } from '../adapters/system-timer';
import { createSimpleWebAuthnRelyingParty } from '../adapters/webauthn/simple-webauthn-relying-party';
import { createAuthorizer } from '../domain/authz/authorizer';
import type { BillingEvent, BillingProvider } from '../domain/billing/billing-provider';
import { createBillingService } from '../domain/billing/billing-service';
import { createFixedEntitlements, createSubscriptionEntitlements } from '../domain/billing/entitlements';
import { DASHBOARD_POLICY } from '../domain/authz/policy';
import { createNotifications } from '../domain/notifications/notifications';
import { createAdvisoryEntitlements } from '../domain/licensing/advisory-entitlements';
import { ADVISORY_ORG_PLANS, createFixedOrgPlans, createSubscriptionOrgPlans } from '../domain/billing/org-plans';
import type { Logger } from '../domain/ports/logger';
import type { DashboardMetrics } from '../domain/monitoring/dashboard-metrics';
import { ConfigError, parseConfig, type DashboardConfig, type LicensesConfig } from './config';
import { createUsageRecorder } from '../domain/usage/usage-recorder';
import { authLinks, type DashboardDeps } from './deps';
import { createDevAdapters, type DevAdapters } from './dev-adapters';
import { createHttpApp } from './http/create-http-app';
import { problemResponse } from './http/problem';
import { securityHeaders, withHeaders } from './http/security-headers';
import { renderEmail } from './i18n/render-email';
import { createWorkersRateLimiter, rateLimitRules } from './rate-limiter';

const RP_NAME = 'Promptbook';

function misconfigured(logger: Logger, paths: readonly string[]): Pick<Hono, 'fetch'> {
    logger.error('config.invalid', { paths: paths.join(',') });
    // Fail closed: no request is served on a configuration nobody validated.
    return { fetch: () => withHeaders(problemResponse(503, 'misconfigured'), securityHeaders('production')) };
}

/** Analytics Engine everywhere but dev, where the counters stay in the isolate for the monitoring job to read. */
export function dashboardMetrics(env: Env, config: DashboardConfig, dev: DevAdapters): DashboardMetrics {
    return config.environment === 'dev' ? dev.metrics : createAnalyticsEngineMetrics(env.OPS_METRICS);
}

/**
 * The configured email adapter, counted per template and outcome, or null when its binding is missing; the engines'
 * status objects and the monitoring job send through it too.
 */
export function emailSender(env: Env, config: DashboardConfig, dev: DevAdapters, metrics: DashboardMetrics) {
    switch (config.adapters.email) {
        case 'fake':
            return { email: createMeteredEmailSender(dev.outbox, metrics), devOutbox: dev.outbox };
        case 'cloudflare':
            return env.EMAIL === undefined
                ? null
                : {
                      email: createMeteredEmailSender(
                          createCloudflareEmailSender({
                              binding: env.EMAIL,
                              from: config.emailFrom,
                              render: renderEmail,
                          }),
                          metrics,
                      ),
                      devOutbox: null,
                  };
    }
}

function billingProvider(
    config: DashboardConfig,
    adapter: 'stripe' | 'fake',
    dev: DevAdapters,
    deliver: (event: BillingEvent, signal: AbortSignal) => Promise<unknown>,
): BillingProvider | null {
    const verifyWebhook =
        config.stripeWebhookSecret === null
            ? rejectAllWebhooks
            : createStripeWebhookVerifier({ secret: config.stripeWebhookSecret, clock: systemClock });
    switch (adapter) {
        case 'fake':
            return createFakeBillingProvider({
                state: dev.billing,
                random: cryptoRandom,
                clock: systemClock,
                dashboardOrigin: config.dashboardOrigin,
                verifyWebhook,
                deliver,
            });
        case 'stripe':
            return config.stripeSecretKey === null
                ? null
                : createStripeBillingProvider({
                      api: createStripeApi(config.stripeSecretKey),
                      dashboardOrigin: config.dashboardOrigin,
                      verifyWebhook,
                  });
    }
}

function rateLimiter(env: Env, config: DashboardConfig, dev: DevAdapters) {
    switch (config.adapters.rateLimit) {
        case 'memory':
            return createMemoryRateLimiter(systemClock, rateLimitRules(config), dev.rateLimitWindows);
        case 'workers':
            return createWorkersRateLimiter({
                clock: systemClock,
                hmacKey: config.rateLimitHmacKey,
                options: env.RATE_LIMIT_OPTIONS,
                verify: env.RATE_LIMIT_VERIFY,
                publicRead: env.RATE_LIMIT_PUBLIC_READ,
                webhook: env.RATE_LIMIT_WEBHOOK,
                registry: env.RATE_LIMIT_REGISTRY,
                presence: env.RATE_LIMIT_PRESENCE,
                heartbeat: env.RATE_LIMIT_HEARTBEAT,
                hourly: env.HOURLY_RATE_LIMITER,
                rules: rateLimitRules(config),
            });
    }
}

/**
 * With billing `off` there is no provider and no billing service, so no Stripe route is mounted; entitlements are the
 * fixed grant. Null when the configured provider cannot be built.
 */
/** The website's App APIs, server to server with the shared secret (ADR 0021). */
function websiteApi(licenses: LicensesConfig) {
    return {
        websiteOrigin: licenses.websiteOrigin,
        secret: licenses.secret,
        fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
    };
}

function billingWiring(
    config: DashboardConfig,
    dev: DevAdapters,
    db: ReturnType<typeof createDatabase>,
    logger: Logger,
): Pick<DashboardDeps, 'billing' | 'entitlements' | 'orgPlans'> | null {
    if (config.billing.adapter === 'website') {
        return { billing: null, entitlements: createAdvisoryEntitlements(), orgPlans: ADVISORY_ORG_PLANS };
    }
    if (config.billing.adapter === 'off') {
        return {
            billing: null,
            entitlements: createFixedEntitlements(config.billing.grant),
            orgPlans: createFixedOrgPlans(config.billing.grant),
        };
    }
    const catalogue = config.billing.plans;
    const store = createD1BillingStore(db);
    // The fake's Checkout completes through the webhook's own handler, which needs the service it belongs to.
    const provider = billingProvider(config, config.billing.adapter, dev, (event, signal) =>
        billing.handleEvent(event, signal),
    );
    if (provider === null) {
        return null;
    }
    const billing = createBillingService({ store, provider, catalogue, clock: systemClock, logger });
    return {
        billing,
        entitlements: createSubscriptionEntitlements({ store, catalogue }),
        orgPlans: createSubscriptionOrgPlans({ store, catalogue }),
    };
}

/** The composition root. Called per request: building it is cheap; state that must outlive a request is in `devAdapters`. */
export function createDashboard(
    env: Env,
    options: { readonly viteDevServer: boolean; readonly devAdapters?: DevAdapters },
): Pick<Hono, 'fetch'> {
    let config: DashboardConfig;
    try {
        config = parseConfig(env);
    } catch (error) {
        if (!(error instanceof ConfigError)) {
            throw error;
        }
        return misconfigured(createConsoleLogger({ service: 'dashboard' }), error.paths);
    }
    const logger = createConsoleLogger({ service: 'dashboard', environment: config.environment });
    const dev = options.devAdapters ?? createDevAdapters();
    const metrics = dashboardMetrics(env, config, dev);
    const email = emailSender(env, config, dev, metrics);
    if (email === null) {
        return misconfigured(logger, ['EMAIL']);
    }
    const db = createDatabase(env.DB);
    const billing = billingWiring(config, dev, db, logger);
    if (billing === null) {
        return misconfigured(logger, ['STRIPE_SECRET_KEY']);
    }
    const customHostnames = createD1CustomHostnameStore(db);
    const licensing: DashboardDeps['licensing'] =
        config.licenses === null
            ? null
            : {
                  store: createD1WebsiteLicensingStore(db, {
                      websiteOrigin: config.licenses.websiteOrigin,
                      clock: systemClock,
                  }),
                  licenses: createWebsiteLicenseHttpApi(websiteApi(config.licenses)),
                  identities: createWebsiteIdentityExchange(websiteApi(config.licenses)),
              };
    const notificationStore = createD1NotificationStore(db);
    const recipients = createD1RecipientDirectory(db);
    const deps: DashboardDeps = {
        config,
        clock: systemClock,
        random: cryptoRandom,
        timer: systemTimer,
        logger,
        metrics,
        authorizer: createAuthorizer({ clock: systemClock, policy: DASHBOARD_POLICY }),
        store: createD1AuthStore(db),
        ...billing,
        linkCodes: createD1LinkCodeStore(db),
        vpsProviders: {
            digitalocean: digitalOceanProvider(
                fetch,
                config.dashboardOrigin,
                digitalOceanClient(
                    fetch,
                    createD1VpsClientStore(db),
                    config.dashboardOrigin + VPS_CALLBACK,
                    config.digitalOcean?.clientId,
                ),
            ),
        },
        installReleases:
            config.environment === 'dev'
                ? createConfiguredEngineInstallReleaseSource()
                : createFetchEngineInstallReleaseSource({
                      fetch: (url, init) =>
                          fetch(url, {
                              ...init,
                              cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 300, '400-599': 0 } },
                          }),
                  }),
        engines: createD1EngineStore(db),
        teams: createD1TeamStore(db),
        notifications: createNotifications({
            store: notificationStore,
            directory: recipients,
            clock: systemClock,
            random: cryptoRandom,
        }),
        recipients,
        notificationStore,
        unsubscribeTokens: createHmacUnsubscribeTokens(config.rateLimitHmacKey),
        memberKey: memberKeySource(config.memberKeySeed),
        platformEngines: createD1PlatformEngineStore(db),
        unlinkNonces: createD1UnlinkNonceStore(db),
        relayTokens: createD1RelayTokenStore(db),
        registry: createD1RegistryReader(db),
        engineHostnames: customHostnames,
        customHostnames,
        dns: createDohDnsResolver({ fetch: (input, init) => fetch(input, init) }),
        heartbeatEngines: createD1HeartbeatEngineReader(db),
        engineStatus: createDurableObjectEngineStatus(env.ENGINE_STATUS),
        relayPresence: createD1RelayPresenceStore(db),
        usage: createUsageRecorder({ store: createD1UsageStore(db), clock: systemClock, random: cryptoRandom, logger }),
        metering: createD1MeteringStore(db),
        organizationDirectory: createD1OrganizationDirectoryStore(db),
        licensing,
        relyingParty: createSimpleWebAuthnRelyingParty({ origin: config.dashboardOrigin, rpName: RP_NAME }),
        rateLimiter: rateLimiter(env, config, dev),
        links: authLinks(config.dashboardOrigin),
        ...email,
    };
    return createHttpApp({ ...deps, assets: env.ASSETS, viteDevServer: options.viteDevServer }).app;
}
