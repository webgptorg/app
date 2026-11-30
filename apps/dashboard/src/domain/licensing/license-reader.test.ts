import { describe, expect, it } from 'vitest';

import { BUSINESS_CAPABILITIES, createFakeWebsiteLicenseApi } from '../../testing/fake-website-license-api';
import type { LogFields, Logger } from '../ports/logger';
import type { LicenseRead, StoredLicense, WebsiteLicenseApi, WebsiteLicenseStore } from './license-contract';
import { createLicenseReader } from './license-reader';

const SUBJECT = '4408b4d6-6005-4b77-97eb-fdd67847ee92';
const OTHER = '4408b4d6-6005-4b77-97eb-fdd67847ee93';
const START = Date.parse('2026-11-13T00:00:00.000Z');
const signal = new AbortController().signal;
const grant = {
    id: '4408b4d6-6005-4b77-97eb-fdd67847ee94',
    validFrom: '2026-11-01T00:00:00.000Z',
    validUntil: null,
    capabilities: BUSINESS_CAPABILITIES,
};

function setup(options: { readonly subject?: string | null; readonly owners?: readonly string[] } = {}) {
    let now = START;
    let owners = options.owners ?? [];
    const subject = options.subject === undefined ? SUBJECT : options.subject;
    const website = createFakeWebsiteLicenseApi({ nowMs: () => now });
    website.set(SUBJECT, { grants: [grant], status: 'active', label: 'Business' });
    const saved = new Map<string, StoredLicense>();
    const store: WebsiteLicenseStore = {
        subjectForOrg: () => Promise.resolve(subject),
        ownerEmails: () => Promise.resolve(owners),
        readLicense: (orgId) => Promise.resolve(saved.get(orgId) ?? null),
        saveLicense: (orgId, stored) => {
            saved.set(orgId, stored);
            return Promise.resolve();
        },
    };
    const logged: LogFields[] = [];
    const record = (_event: string, fields: LogFields = {}) => {
        logged.push(fields);
    };
    const logger: Logger = { info: record, warn: record, error: record };
    const make = (api: WebsiteLicenseApi = website.api) =>
        createLicenseReader({ api, store, nowMs: () => now, logger });
    return {
        website,
        saved,
        logged,
        make,
        advance: (ms: number) => {
            now += ms;
        },
        setOwners: (next: readonly string[]) => {
            owners = next;
        },
    };
}

function licenseOf(read: LicenseRead | null) {
    if (read === null || read.kind === 'unknown') throw new Error('no licence');
    return read.license;
}

describe('createLicenseReader', () => {
    it('has nobody to ask without a linked account or an owner with a verified address', async () => {
        const { make, website } = setup({ subject: null });
        expect(await make().read('org', signal)).toBeNull();
        expect(website.lookups).toEqual([]);
    });

    it('fetches, stores and then serves the stored licence until refreshAfterSeconds', async () => {
        const { make, website, saved, advance } = setup();
        const first = await make().read('org', signal);
        expect(first).toMatchObject({ kind: 'current', license: { status: 'active', label: 'Business' } });
        expect(saved.get('org')).toEqual({ account: SUBJECT, license: licenseOf(first) });
        advance(899_000);
        expect((await make().read('org', signal))?.kind).toBe('current');
        expect(website.lookups).toEqual([SUBJECT]);
        advance(2_000);
        await make().read('org', signal);
        expect(website.lookups).toEqual([SUBJECT, SUBJECT]);
    });

    it('keeps the stored licence as stale through an outage, logs why, and is unknown without one', async () => {
        const { make, website, advance, logged } = setup();
        const first = await make().read('org', signal);
        advance(901_000);
        website.outage = true;
        expect(await make().read('org', signal)).toEqual({ kind: 'stale', license: licenseOf(first) });
        expect(await make().read('other-org', signal)).toEqual({ kind: 'unknown' });
        expect(logged).toEqual([
            { orgId: 'org', reason: 'network', stale: true },
            { orgId: 'other-org', reason: 'network', stale: false },
        ]);
    });

    it('refuses an answer for another account or from the future, and never stores it', async () => {
        const { make, saved } = setup();
        const fake = createFakeWebsiteLicenseApi({ nowMs: () => START });
        fake.set(SUBJECT, { grants: [grant] });
        const answersFor = (subject: string, generatedAt: number): WebsiteLicenseApi => ({
            lookup: async (account, abort) => {
                const license = await fake.api.lookup(account, abort);
                const at = new Date(generatedAt).toISOString();
                const snapshot = license.snapshot === null ? null : { ...license.snapshot, subject, generatedAt: at };
                return { ...license, generatedAt: at, snapshot };
            },
        });
        expect(await make(answersFor(OTHER, START)).read('org', signal)).toEqual({ kind: 'unknown' });
        expect(await make(answersFor(SUBJECT, START + 120_001)).read('org', signal)).toEqual({ kind: 'unknown' });
        expect(saved.size).toBe(0);
    });

    it('drops a stored licence of another account, even during an outage', async () => {
        const { make, website, saved } = setup();
        await make().read('org', signal);
        const stored = saved.get('org');
        if (stored === undefined) throw new Error('nothing stored');
        saved.set('org', { ...stored, account: OTHER });
        website.outage = true;
        expect(await make().read('org', signal)).toEqual({ kind: 'unknown' });
    });

    describe('without a linked account, by the owners’ verified addresses', () => {
        it('asks for each owner, trimmed and lowercased only, and the best status wins', async () => {
            const { make, website } = setup({
                subject: null,
                owners: [' Ada.Lovelace+work@Example.test', 'grace@example.test', 'nobody@example.test'],
            });
            website.set('ada.lovelace+work@example.test', { grants: [], status: 'expired', label: 'Skončila' });
            website.set('grace@example.test', { grants: [grant], status: 'trial', label: 'Business – zkušební' });
            const read = await make().read('org', signal);
            expect(website.lookups).toEqual([
                'ada.lovelace+work@example.test',
                'grace@example.test',
                'nobody@example.test',
            ]);
            expect(read).toMatchObject({ kind: 'current', license: { status: 'trial' } });
        });

        it('takes the website’s "none" for an address it does not know, and keeps it until it refreshes', async () => {
            const { make, website, advance } = setup({ subject: null, owners: ['ada@example.test'] });
            expect(await make().read('org', signal)).toMatchObject({
                kind: 'current',
                license: { status: 'none', snapshot: null },
            });
            advance(60_000);
            await make().read('org', signal);
            expect(website.lookups).toEqual(['ada@example.test']);
        });

        it('asks again when the owners change, and shows nothing stored for the old ones', async () => {
            const { make, website, setOwners, saved } = setup({ subject: null, owners: ['ada@example.test'] });
            website.set('ada@example.test', { grants: [grant], status: 'active', label: 'Business' });
            await make().read('org', signal);
            expect(saved.get('org')?.account).toMatch(/^owners:[0-9a-f]{64}$/);
            setOwners(['grace@example.test']);
            website.outage = true;
            expect(await make().read('org', signal)).toEqual({ kind: 'unknown' });
        });

        it('needs every owner to answer: one that did not might hold the better licence', async () => {
            const { make, website } = setup({ subject: null, owners: ['ada@example.test', 'grace@example.test'] });
            website.set('ada@example.test', { grants: [], status: 'none' });
            const flaky: WebsiteLicenseApi = {
                lookup: (account, abort) =>
                    'email' in account && account.email === 'grace@example.test'
                        ? Promise.reject(new Error('503'))
                        : website.api.lookup(account, abort),
            };
            expect(await make(flaky).read('org', signal)).toEqual({ kind: 'unknown' });
        });

        it('skips addresses the website would refuse and asks at most ten owners', async () => {
            const owners = [
                `${'a'.repeat(250)}@x.test`,
                '   ',
                ...Array.from({ length: 12 }, (_, i) => `o${String(i).padStart(2, '0')}@x.test`),
            ];
            const { make, website } = setup({ subject: null, owners });
            await make().read('org', signal);
            expect(website.lookups).toHaveLength(10);
            expect(website.lookups[0]).toBe('o00@x.test');
        });

        it('ranks an answer without a status below any the website stated', async () => {
            const { make, website } = setup({ subject: null, owners: ['ada@example.test', 'grace@example.test'] });
            website.set('grace@example.test', { grants: [], status: 'expired' });
            const silent: WebsiteLicenseApi = {
                lookup: async (account, abort) => {
                    const license = await website.api.lookup(account, abort);
                    return 'email' in account && account.email === 'ada@example.test'
                        ? { ...license, status: null }
                        : license;
                },
            };
            expect(await make(silent).read('org', signal)).toMatchObject({ license: { status: 'expired' } });
        });
    });
});
