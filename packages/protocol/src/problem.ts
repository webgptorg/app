import { z } from 'zod';

import { Timestamp } from './ids';

export const PROBLEM_DETAILS_MAX_BYTES = 8192;

/**
 * Why an engine is refused with `engine-suspended` (ADR 0028). `removed`: by its organization or by itself (unlink), for
 * good; the engine stops heartbeats and tunnels until it is linked again under a new identity. `suspended`: by the
 * platform, for abuse or non-payment, and may be lifted; the engine keeps its interval.
 */
export const SuspensionReason = z.enum(['removed', 'suspended']);
export type SuspensionReason = z.infer<typeof SuspensionReason>;

const shape = {
    type: z.string().min(1).max(2048),
    title: z.string().min(1).max(256),
    status: z.int().min(400).max(599),
    detail: z.string().max(4096).optional(),
    code: z
        .string()
        .max(64)
        .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
    /** Only on a stale heartbeat or unlink timestamp: the dashboard's clock, so the engine can show its skew. */
    serverTime: Timestamp.optional(),
    /** Only with `engine-suspended`: why, so the engine can stop for good or keep trying (ADR 0028). */
    reason: SuspensionReason.optional(),
};

/**
 * RFC 9457 problem details for dashboard API errors, as the dashboard sends them. Same shape as engine-api's (C-04),
 * defined again because `engine-api` and `protocol` never import each other. `code` is a stable token, open so that
 * every dashboard route can add its own; the registration codes are `REGISTRATION_ERROR_CODE`.
 */
export const ProblemDetails = z.strictObject(shape);
export type ProblemDetails = z.infer<typeof ProblemDetails>;

/**
 * What the engine parses a dashboard problem with: known members validated, unknown ones stripped (ADR 0010 §3). A
 * `reason` this version does not know reads as absent, which an engine handles as `suspended`: it keeps its interval
 * rather than stopping on a value it cannot interpret.
 */
export const TolerantProblemDetails = z.object({ ...shape, reason: SuspensionReason.optional().catch(undefined) });

/**
 * Registration failures. `invalid-link-code` covers a bad, expired and used code alike, so the dashboard is no oracle.
 * `engine-exists` (409): the engine ID derived from the key belongs to another organisation. `engine-suspended` (403):
 * the engine was removed or is suspended, as `reason` says. `not-entitled` (403): the account's plan includes no engines; final, like
 * `engine-limit`. `rate-limited` (429): too many attempts from this address; the only retryable one. Codes are only
 * ever added, so an engine handles one it does not know like a 5xx.
 */
export const REGISTRATION_ERROR_CODE = Object.freeze({
    invalidLinkCode: 'invalid-link-code',
    engineExists: 'engine-exists',
    engineSuspended: 'engine-suspended',
    engineLimit: 'engine-limit',
    badSignature: 'bad-signature',
    notEntitled: 'not-entitled',
    rateLimited: 'rate-limited',
} as const);

export type RegistrationErrorCode = (typeof REGISTRATION_ERROR_CODE)[keyof typeof REGISTRATION_ERROR_CODE];
