import type {
    LicenseGrant,
    LicenseSnapshot,
    WebsiteLicense,
    WebsiteLicenseApi,
    WebsiteLicenseStatus,
} from '../domain/licensing/license-contract';

export const FAKE_LICENSE_ORIGIN = 'https://www.ptbk.io';
const MANAGE_URL = `${FAKE_LICENSE_ORIGIN}/cs/pricing/predplatne`;

export const BUSINESS_CAPABILITIES: LicenseGrant['capabilities'] = {
    engineProjects: 1,
    specialists: 10,
    controllingUsers: 5,
    harnessInstances: null,
    browserProfiles: 5,
    remoteControl: true,
};

export interface FakeLicenseAccount {
    readonly grants: readonly LicenseGrant[];
    readonly status?: WebsiteLicenseStatus;
    readonly label?: string;
    /** For an address: the website account behind it. */
    readonly subject?: string;
}

/**
 * The licence API as a port, for unit tests: no HTTP, a fixed clock and the answers of the website's lookup fixtures
 * (`docs/fixtures/app-license-email-lookup.json` in `webgptorg/ptbk-landing-page-aldaron`). Accounts are set by subject
 * or by address. An unknown subject or an `outage` rejects, as the HTTP adapter does on 404 or 503; an unknown address
 * is the website's "none".
 */
export function createFakeWebsiteLicenseApi(options: { readonly nowMs: () => number }) {
    const accounts = new Map<string, FakeLicenseAccount>();
    const lookups: string[] = [];
    const license = (subject: string | null, found: FakeLicenseAccount | undefined): WebsiteLicense => {
        const generatedAt = new Date(options.nowMs()).toISOString();
        const snapshot: LicenseSnapshot | null =
            subject === null || found === undefined
                ? null
                : {
                      version: 1,
                      subject,
                      generatedAt,
                      refreshAfterSeconds: 900,
                      enforcement: 'advisory',
                      manageUrl: MANAGE_URL,
                      grants: [...found.grants],
                  };
        return {
            status: found?.status ?? (subject === null ? 'none' : null),
            label: found?.label ?? null,
            generatedAt,
            refreshAfterSeconds: 900,
            manageUrl: MANAGE_URL,
            snapshot,
        };
    };
    const fake = {
        outage: false,
        lookups,
        /** By subject, or by address (anything with an `@`), with the subject the website would send for it. */
        set(key: string, account: FakeLicenseAccount) {
            accounts.set(key, account);
        },
        api: {
            lookup(account, signal): Promise<WebsiteLicense> {
                const key = 'subject' in account ? account.subject : account.email;
                lookups.push(key);
                const found = accounts.get(key);
                if (fake.outage || signal.aborted || ('subject' in account && found === undefined)) {
                    return Promise.reject(new Error('License service unavailable'));
                }
                if ('subject' in account) return Promise.resolve(license(account.subject, found));
                return found === undefined
                    ? Promise.resolve({ ...license(null, undefined), label: 'Bez aktivní licence' })
                    : Promise.resolve(license(found.subject ?? crypto.randomUUID(), found));
            },
        } satisfies WebsiteLicenseApi,
    };
    return fake;
}
