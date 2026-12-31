import type { FakeEmailSender } from '../adapters/email/fake-email-sender';
import type { AuthLinks } from '../domain/auth/auth-deps';
import type { AuthStore } from '../domain/auth/auth-store';
import type { BillingService } from '../domain/billing/billing-service';
import type { OrganizationDirectoryStore } from '../domain/admin/organization-directory';
import type { Entitlements } from '../domain/billing/entitlements';
import type { OrgPlans } from '../domain/billing/org-plans';
import type { Authorizer } from '../domain/authz/authorizer';
import type { DashboardAction } from '../domain/authz/policy';
import type { CustomHostnameStore } from '../domain/custom-hostnames/custom-hostname-store';
import type { PlatformEngineStore } from '../domain/engines/platform-engine-store';
import type { UnlinkNonceStore } from '../domain/engines/unlink-nonce-store';
import type { EngineStore } from '../domain/registration/engine-store';
import type { EngineInstallReleaseSource } from '../domain/registration/engine-install-release-source';
import type { LinkCodeStore } from '../domain/registration/link-code-store';
import type { MemberKeySource } from '../domain/teams/member-key';
import type { TeamStore } from '../domain/teams/team-store';
import type { EngineHostnameStore } from '../domain/registry/engine-hostname-store';
import type { RegistryReader } from '../domain/registry/registry-reader';
import type { RelayTokenStore } from '../domain/registry/relay-token-store';
import type { RelayPresenceStore } from '../domain/presence/relay-presence-store';
import type { EngineStatusDirectory } from '../domain/status/engine-status-directory';
import type { HeartbeatEngineReader } from '../domain/status/heartbeat-engine-reader';
import type { Clock } from '../domain/ports/clock';
import type { DnsResolver } from '../domain/ports/dns-resolver';
import type { EmailSender } from '../domain/ports/email-sender';
import type { Logger } from '../domain/ports/logger';
import type { Random } from '../domain/ports/random';
import type { RateLimiter } from '../domain/ports/rate-limiter';
import type { RelyingParty } from '../domain/ports/relying-party';
import type { Timer } from '../domain/ports/timer';
import type { DashboardMetrics } from '../domain/monitoring/dashboard-metrics';
import type { NotificationStore } from '../domain/notifications/notification-store';
import type { Notifications } from '../domain/notifications/notifications';
import type { RecipientDirectory } from '../domain/notifications/recipient-directory';
import type { UnsubscribeTokens } from '../domain/notifications/unsubscribe-tokens';
import type { UsageRecorder } from '../domain/usage/usage-recorder';
import type { MeteringStore } from '../domain/metering/metering-store';
import type { WebsiteLicenseApi } from '../domain/licensing/license-contract';
import type { WebsiteIdentityExchange } from '../domain/licensing/website-access';
import type { WebsiteLicensingStore } from '../domain/licensing/website-licensing-store';
import type { CloudOffer } from '../shared/vps';
import type { VpsProvider } from '../domain/registration/vps-provider';
import type { DashboardConfig } from './config';

/** Everything handlers may use. Later tasks add their ports here, built from the adapters `config.adapters` selects. */
export interface DashboardDeps {
    readonly vpsProviders?: Readonly<Partial<Record<CloudOffer['provider'], VpsProvider>>>;
    readonly config: DashboardConfig;
    readonly clock: Clock;
    readonly random: Random;
    /** Deadlines, such as the engine list's per-engine status timeout. */
    readonly timer: Timer;
    readonly logger: Logger;
    /** Aggregate counters (I-04): Analytics Engine, or memory in dev. */
    readonly metrics: DashboardMetrics;
    readonly authorizer: Authorizer<DashboardAction>;
    readonly store: AuthStore;
    readonly relyingParty: RelyingParty;
    readonly email: EmailSender;
    readonly rateLimiter: RateLimiter;
    readonly links: AuthLinks;
    /** Null with billing `off`: nothing is sold, and no Checkout, portal or webhook route is mounted. */
    readonly billing: BillingService | null;
    /** What every gated action asks (ADR 0017); nothing outside billing sees plans or the provider. */
    readonly entitlements: Entitlements;
    readonly linkCodes: LinkCodeStore;
    readonly installReleases: EngineInstallReleaseSource;
    readonly engines: EngineStore;
    /** Teams, their people, invitations and the member revocations owed to engines (ADR 0018). */
    readonly teams: TeamStore;
    /** Signs access tickets and member revocations; resolves to null without a configured key. */
    readonly memberKey: MemberKeySource;
    /** Nonces of engines' signed unlinks, each kept for its lifetime (ADR 0028). */
    readonly unlinkNonces: UnlinkNonceStore;
    /** Platform admins' unscoped read and suspension of any engine (I-05). */
    readonly platformEngines: PlatformEngineStore;
    readonly relayTokens: RelayTokenStore;
    /** Relays' unscoped read of engines (D-04). */
    readonly registry: RegistryReader;
    /** Active custom hostnames with their claims, for the registry and the engine pages. */
    readonly engineHostnames: EngineHostnameStore;
    /** The platform admin's side of the same table (D-08). */
    readonly customHostnames: CustomHostnameStore;
    /** Where admins' DNS checks of custom hostnames go. */
    readonly dns: DnsResolver;
    /** Heartbeats' unscoped read of `engines` (D-05). */
    readonly heartbeatEngines: HeartbeatEngineReader;
    /** One status object per engine: heartbeats, offline detection, alerts. */
    readonly engineStatus: EngineStatusDirectory;
    /** Which relays hold a ready tunnel for which engines, as the relays report it (R-07). */
    readonly relayPresence: RelayPresenceStore;
    /** What producers tell people through (D-41): `notify` for platform kinds, `syncAttention` for engine counts. */
    readonly notifications: Notifications;
    /** Who is who to a project, as notifications resolve it; the bell reads who removed a project through it. */
    readonly recipients: RecipientDirectory;
    /** The bell's and the preferences' rows. */
    readonly notificationStore: NotificationStore;
    readonly unsubscribeTokens: UnsubscribeTokens;
    /** Funnel events (ADR 0022), best effort: handlers pass `record` to `waitUntil`. */
    readonly usage: UsageRecorder;
    /** What the meters count and their daily history (ADR 0025). */
    readonly metering: MeteringStore;
    /** Every organization for the staff console (D-44), and the plans they hold, read once per request. */
    readonly organizationDirectory: OrganizationDirectoryStore;
    readonly orgPlans: OrgPlans;
    /**
     * Wherever licences are read (`config.licenses`, ADR 0021): the link to a website account and the last licence
     * read, and the two website APIs the App calls server to server, each behind its port. Null otherwise, and then no
     * licensing route is mounted and no licence is checked.
     */
    readonly licensing: {
        readonly store: WebsiteLicensingStore;
        readonly licenses: WebsiteLicenseApi;
        readonly identities: WebsiteIdentityExchange;
    } | null;
    /** The fake outbox behind `email` when `config.adapters.email` is `fake` (dev only), else null. */
    readonly devOutbox: FakeEmailSender | null;
}

export function authLinks(dashboardOrigin: string): AuthLinks {
    return {
        signup: (token) => `${dashboardOrigin}/signup#${token}`,
        recovery: (token, via) => `${dashboardOrigin}/recover${via === undefined ? '' : `?via=${via}`}#${token}`,
        signIn: () => `${dashboardOrigin}/continue`,
        recover: () => `${dashboardOrigin}/recover`,
        invite: (token) => `${dashboardOrigin}/invites#${token}`,
    };
}
