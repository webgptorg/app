import type { LicenseSnapshot, WebsiteLicense, WebsiteLicenseStatus } from '../domain/licensing/license-contract';
import { randomAlphanumeric } from './billing-fixtures';

/** Generated per run, so no credential-shaped literal sits in the repo for a scanner to flag. */
export function syntheticLicenseSecret(): string {
    return randomAlphanumeric(48);
}

/** A website answer around a snapshot, its metadata taken from it, as the subject lookup gives it. */
export function licenseFromSnapshot(
    snapshot: LicenseSnapshot,
    website: { readonly status?: WebsiteLicenseStatus | null; readonly label?: string | null } = {},
): WebsiteLicense {
    return {
        status: website.status ?? null,
        label: website.label ?? null,
        generatedAt: snapshot.generatedAt,
        refreshAfterSeconds: snapshot.refreshAfterSeconds,
        manageUrl: snapshot.manageUrl,
        snapshot,
    };
}
