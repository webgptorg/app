import { z } from 'zod';

const capacity = z.number().int().nonnegative().max(1_000_000).nullable();
export const licenseCapabilitiesSchema = z.object({
    engineProjects: capacity,
    specialists: capacity,
    controllingUsers: capacity,
    harnessInstances: capacity,
    browserProfiles: capacity,
    remoteControl: z.boolean(),
});
export const licenseGrantSchema = z.object({
    id: z.uuid(),
    validFrom: z.iso.datetime({ offset: true }),
    validUntil: z.iso.datetime({ offset: true }).nullable(),
    capabilities: licenseCapabilitiesSchema,
});
/**
 * The manage link is shown as a link, so it must stay on the website: any locale or page there, never another origin,
 * plain http, or credentials smuggled into the URL.
 */
export function manageUrlSchema(websiteOrigin: string) {
    return z
        .url({ protocol: /^https$/ })
        .max(2048)
        .refine((value) => {
            const url = new URL(value);
            return url.origin === websiteOrigin && url.username === '' && url.password === '';
        }, 'must be on the website origin');
}
const refreshAfterSecondsSchema = z.number().int().min(60).max(86400);

/** Responses are forward compatible; server requests remain strict at the website boundary. */
export function licenseSnapshotSchema(websiteOrigin: string) {
    return z.object({
        version: z.literal(1),
        subject: z.uuid(),
        generatedAt: z.iso.datetime({ offset: true }),
        refreshAfterSeconds: refreshAfterSecondsSchema,
        enforcement: z.literal('advisory'),
        manageUrl: manageUrlSchema(websiteOrigin),
        grants: z.array(licenseGrantSchema).max(1000),
    });
}
export type LicenseGrant = z.infer<typeof licenseGrantSchema>;
export type LicenseSnapshot = z.infer<ReturnType<typeof licenseSnapshotSchema>>;

/** The website's own reading of an account's licences, as its lookup API words it. */
export const WEBSITE_LICENSE_STATUSES = ['active', 'trial', 'scheduled', 'expired', 'none'] as const;
export type WebsiteLicenseStatus = (typeof WEBSITE_LICENSE_STATUSES)[number];

/** Plain text the website shows as the plan's name ("Business"); rendered as text, never decides anything. */
export const licenseLabelSchema = z
    .string()
    .min(1)
    .max(160)
    .regex(/^[^<>\p{Cc}]+$/u);

/**
 * The website's answer for one account: its own status and plan name where its API sends them (the email lookup does,
 * the subject lookup does not, and then the App derives the status from the grants), when it answered, how long that
 * answer holds, and the grants. `snapshot` is null when the website knows no account for the address: no licence, said
 * for sure, which an outage never is.
 */
export interface WebsiteLicense {
    readonly status: WebsiteLicenseStatus | null;
    readonly label: string | null;
    readonly generatedAt: string;
    readonly refreshAfterSeconds: number;
    readonly manageUrl: string;
    readonly snapshot: LicenseSnapshot | null;
}

export function websiteLicenseSchema(websiteOrigin: string) {
    return z.object({
        status: z.enum(WEBSITE_LICENSE_STATUSES).nullable(),
        label: licenseLabelSchema.nullable(),
        generatedAt: z.iso.datetime({ offset: true }),
        refreshAfterSeconds: refreshAfterSecondsSchema,
        manageUrl: manageUrlSchema(websiteOrigin),
        snapshot: licenseSnapshotSchema(websiteOrigin).nullable(),
    });
}

/**
 * How the website finds an organization's account: the subject a handoff linked, or else an owner's address that the
 * App verified itself. The website knows customers by email only; it has no organizations.
 */
export type WebsiteAccountRef = { readonly subject: string } | { readonly email: string };

/**
 * The website's licence API (ADR 0021), server to server. Rejects on any failure, an unknown subject included: an
 * outage must never read as "no licence". An unknown address resolves, as the website's own "none". The HTTP adapter
 * is `adapters/licensing/website-license-api.ts`.
 */
export interface WebsiteLicenseApi {
    lookup(account: WebsiteAccountRef, signal: AbortSignal): Promise<WebsiteLicense>;
}

export type LicenseDimension = 'specialists' | 'controllingUsers' | 'harnessInstances' | 'browserProfiles';
export interface EngineLicenseUsage {
    readonly id: string;
    /** Null is unknown, not zero. Legacy heartbeat agents/members are not commercial specialist/user counts. */
    readonly counts: Readonly<Record<LicenseDimension, number | null>>;
}
/** A licence as read for one account: `account` names it (the subject, or a digest of the owners' addresses). */
export interface StoredLicense {
    readonly account: string;
    readonly license: WebsiteLicense;
}
export interface WebsiteLicenseStore {
    subjectForOrg(orgId: string): Promise<string | null>;
    /** The addresses of the organization's owners that the App verified; never one it has not. */
    ownerEmails(orgId: string): Promise<readonly string[]>;
    /** The last licence read for the organization, validated again on read; null when none or no longer valid. */
    readLicense(orgId: string): Promise<StoredLicense | null>;
    saveLicense(orgId: string, stored: StoredLicense): Promise<void>;
}
export type LicenseRead =
    | { readonly kind: 'current'; readonly license: WebsiteLicense }
    | { readonly kind: 'stale'; readonly license: WebsiteLicense }
    | { readonly kind: 'unknown' };

/**
 * Why the website gave no usable answer, for the log: its HTTP status, `invalid` for a body that does not parse, or
 * `mismatch` for an answer about another account or from the future. Never the address, the body or the credential.
 */
export class LicenseLookupError extends Error {
    readonly reason: string;

    constructor(reason: string) {
        super(`License lookup failed: ${reason}`);
        this.reason = reason;
    }
}
