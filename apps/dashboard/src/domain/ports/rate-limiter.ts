const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

export interface RateLimitRule {
    readonly limit: number;
    readonly windowMs: number;
}

/**
 * Rules ending in `-ip` are keyed by the client IP and may be a route's `rateLimit`, as may rules ending in `-relay`,
 * keyed by the authenticated relay's ID on `relay-token` routes. Rules ending in `-engine` are a route's
 * `engineRateLimit`, keyed by its `:engineId` path segment. The email rules are applied by the flows that send mail.
 * Production adapters only ever see an HMAC of the key.
 */
export const RATE_LIMITS = {
    'signup-start-ip': { limit: 10, windowMs: HOUR_MS },
    'signup-start-email': { limit: 3, windowMs: HOUR_MS },
    'recovery-request-ip': { limit: 10, windowMs: HOUR_MS },
    'recovery-request-email': { limit: 3, windowMs: HOUR_MS },
    // One budget for every endpoint that hands out a WebAuthn challenge to an anonymous caller.
    'options-ip': { limit: 30, windowMs: MINUTE_MS },
    // One budget shared by every WebAuthn verify endpoint.
    'verify-ip': { limit: 30, windowMs: MINUTE_MS },
    // Cheap public reads: the environment, health, the dev outbox.
    'public-read-ip': { limit: 120, windowMs: MINUTE_MS },
    // The website handoff (D-30): its start, its return, which calls the website, and the pending link's read.
    'website-access-ip': { limit: 60, windowMs: HOUR_MS },
    // Engine registration (D-03): link codes are 128-bit, single-use and short-lived, so this caps load, not guessing.
    'registration-ip': { limit: 100, windowMs: HOUR_MS },
    // Stripe webhooks: generous, since Stripe sends bursts from few addresses and retries anything refused.
    'webhook-ip': { limit: 600, windowMs: MINUTE_MS },
    // Registry reads (D-04): each relay re-reads every connected engine once per 5-minute TTL, plus new tunnels.
    'registry-relay': { limit: 600, windowMs: MINUTE_MS },
    // Presence reports (R-07): one a minute plus at most one per 5-second change window, so about 13 at worst.
    'presence-relay': { limit: 30, windowMs: MINUTE_MS },
    // One-click unsubscribe (D-41): mail providers post it from few addresses, a person rarely more than once.
    'unsubscribe-ip': { limit: 120, windowMs: HOUR_MS },
    // Heartbeats (D-05): many engines can share one address behind NAT or at a host.
    'heartbeat-ip': { limit: 600, windowMs: MINUTE_MS },
    // Keyed by the engine ID in the path; the limit is `config.heartbeat.perEngineLimit` (see `rateLimitRules`).
    'heartbeat-engine': { limit: 5, windowMs: MINUTE_MS },
    // An engine removing itself (ADR 0028): once in its life, plus retries. Hosts share addresses, so the IP budget
    // allows a few servers handed back at once; the engine's own budget caps one key holder hammering the route.
    'unlink-ip': { limit: 30, windowMs: HOUR_MS },
    'unlink-engine': { limit: 10, windowMs: HOUR_MS },
} as const satisfies Readonly<Record<string, RateLimitRule>>;

export type RateLimitRuleName = keyof typeof RATE_LIMITS;

/** The limits an adapter counts with: {@link RATE_LIMITS}, with configured rules replaced. */
export type RateLimitRules = Readonly<Record<RateLimitRuleName, RateLimitRule>>;

/** `unavailable`: the limiter could not decide; callers fail closed and treat it as `limited`. */
export type RateLimitOutcome = 'allowed' | 'limited' | 'unavailable';

export interface RateLimiter {
    /** Counts one attempt against `rule` for `key`. */
    consume(rule: RateLimitRuleName, key: string, signal: AbortSignal): Promise<RateLimitOutcome>;
}
