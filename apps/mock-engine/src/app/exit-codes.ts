/**
 * One-shot commands exit with one code per class, so an installer or a script can react without parsing text
 * (installation.md, "First-start output").
 */
export const EXIT_CODE = Object.freeze({
    ok: 0,
    /** Anything else: a broken data directory, an engine that does not answer its control channel. */
    failed: 1,
    usage: 2,
    linkCodeRefused: 3,
    /** `engine-exists`, `engine-suspended`. */
    identityRefused: 4,
    /** `engine-limit`, `not-entitled`. */
    plan: 5,
    /** The dashboard stayed unreachable for the whole retry window (`unlink`: for its one attempt). */
    unreachable: 6,
    /** The dashboard's answer did not match this engine, or it refused our signature or request. */
    answerRefused: 7,
    /** `setup-link`: the engine already has an owner; only `owner --reset` reopens setup. */
    ownerExists: 8,
    /** `setup-link --no-wait`, or a wait that ran out: the address does not work yet. */
    notReady: 9,
    /** `unlink`: the engine holds no registration, so there is nothing to remove. */
    notLinked: 10,
    /** `unlink`: the dashboard does not know this engine, or cannot unlink it; remove the project there instead. */
    removeInDashboard: 11,
    /** `unlink`: the dashboard refused the request's timestamp; the server's clock is off. */
    clockSkew: 12,
} as const);

export type ExitCode = (typeof EXIT_CODE)[keyof typeof EXIT_CODE];
