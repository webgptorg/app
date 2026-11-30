import { sha256Hex } from '../auth/secrets';
import type { Logger } from '../ports/logger';
import {
    LicenseLookupError,
    type LicenseRead,
    type WebsiteAccountRef,
    type WebsiteLicense,
    type WebsiteLicenseApi,
    type WebsiteLicenseStatus,
    type WebsiteLicenseStore,
} from './license-contract';

/** A website clock this far ahead is wrong, and its snapshot would never refresh. */
const MAX_CLOCK_SKEW_MS = 120_000;
/** The website's own cap on the address it is asked about. */
const MAX_EMAIL_LENGTH = 254;
/** Organizations have a handful of owners; this bounds the website calls one refresh makes. */
const MAX_OWNER_LOOKUPS = 10;

/** The website's own precedence: the best any owner holds is the organization's. */
const STATUS_RANK: Readonly<Record<WebsiteLicenseStatus, number>> = {
    active: 4,
    trial: 3,
    scheduled: 2,
    expired: 1,
    none: 0,
};

interface Account {
    /** Stored with the licence, so a changed link or owner list never shows another account's licence. */
    readonly key: string;
    readonly refs: readonly WebsiteAccountRef[];
}

/** Trim and lowercase only, as the website does; dots and plus aliases are part of the address. */
function normalizedEmails(emails: readonly string[]): string[] {
    const normalized = emails.map((email) => email.trim().toLowerCase());
    return [...new Set(normalized)]
        .filter((email) => email.length > 0 && email.length <= MAX_EMAIL_LENGTH)
        .sort()
        .slice(0, MAX_OWNER_LOOKUPS);
}

/** Only owners' answers are ranked, and the email lookup always states a status. */
function rank(license: WebsiteLicense): number {
    return STATUS_RANK[license.status ?? 'none'];
}

/**
 * Server-side polling (ADR 0021): the stored licence until `refreshAfterSeconds`, then the website; on any failure the
 * stored one as stale, or nothing. Neither the credential nor customer content belongs in the SPA.
 *
 * A linked subject is asked for directly. Otherwise each owner's verified address is, and the best status wins: the
 * website knows customers by email only, whoever bought for the organization is one of its owners, and a licence is
 * advisory, so naming the best one any owner holds can never take anything away from anyone.
 */
export function createLicenseReader(deps: {
    readonly api: WebsiteLicenseApi;
    readonly store: WebsiteLicenseStore;
    readonly nowMs: () => number;
    readonly logger: Logger;
}) {
    const fresh = (license: WebsiteLicense) =>
        deps.nowMs() - Date.parse(license.generatedAt) < license.refreshAfterSeconds * 1000;

    async function accountFor(orgId: string): Promise<Account | null> {
        const subject = await deps.store.subjectForOrg(orgId);
        if (subject !== null) {
            return { key: subject, refs: [{ subject }] };
        }
        const emails = normalizedEmails(await deps.store.ownerEmails(orgId));
        if (emails.length === 0) {
            return null;
        }
        return { key: `owners:${await sha256Hex(emails.join('\n'))}`, refs: emails.map((email) => ({ email })) };
    }

    function checked(ref: WebsiteAccountRef, license: WebsiteLicense): WebsiteLicense {
        const forAnother = 'subject' in ref && license.snapshot?.subject !== ref.subject;
        if (forAnother || Date.parse(license.generatedAt) > deps.nowMs() + MAX_CLOCK_SKEW_MS) {
            throw new LicenseLookupError('mismatch');
        }
        return license;
    }

    return {
        /** Null when there is nobody to ask: no linked account and no owner with a verified address. */
        async read(orgId: string, signal: AbortSignal): Promise<LicenseRead | null> {
            const account = await accountFor(orgId);
            if (account === null) return null;
            const stored = await deps.store.readLicense(orgId);
            const cached = stored !== null && stored.account === account.key ? stored.license : null;
            if (cached !== null && fresh(cached)) return { kind: 'current', license: cached };
            try {
                // Every owner must answer: one that did not might hold the better licence.
                const answers = await Promise.all(
                    account.refs.map(async (ref) => checked(ref, await deps.api.lookup(ref, signal))),
                );
                const license = answers.reduce((best, next) => (rank(next) > rank(best) ? next : best));
                await deps.store.saveLicense(orgId, { account: account.key, license });
                return { kind: 'current', license };
            } catch (error) {
                // This status affects a notice only. Auth and security checks independently fail closed.
                deps.logger.warn('license.lookup-failed', {
                    orgId,
                    reason: error instanceof LicenseLookupError ? error.reason : 'network',
                    stale: cached !== null,
                });
                return cached === null ? { kind: 'unknown' } : { kind: 'stale', license: cached };
            }
        },
    };
}
