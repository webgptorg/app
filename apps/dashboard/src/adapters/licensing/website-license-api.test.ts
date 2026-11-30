import { expect, it } from 'vitest';

import { createWebsiteLicenseHttpApi } from './website-license-api';
import type { LicenseSnapshot } from '../../domain/licensing/license-contract';

const subject = '4408b4d6-6005-4b77-97eb-fdd67847ee92';
const snapshot: LicenseSnapshot = {
    version: 1,
    subject,
    generatedAt: '2026-11-13T00:00:00.000Z',
    refreshAfterSeconds: 900,
    enforcement: 'advisory',
    manageUrl: 'https://www.ptbk.io/cs/pricing/predplatne',
    grants: [],
};
const signal = new AbortController().signal;

function api(answer: (url: string, init: RequestInit | undefined) => Response, websiteOrigin = 'https://www.ptbk.io') {
    return createWebsiteLicenseHttpApi({
        websiteOrigin,
        secret: 'server-only',
        fetch: (url, init) => Promise.resolve(answer(url instanceof Request ? url.url : url.toString(), init)),
    });
}

const grant = {
    id: '4408b4d6-6005-4b77-97eb-fdd67847ee93',
    validFrom: '2026-11-01T00:00:00.000Z',
    validUntil: '2026-12-01T00:00:00.000Z',
    capabilities: {
        engineProjects: 1,
        specialists: 10,
        controllingUsers: 5,
        harnessInstances: null,
        browserProfiles: 5,
        remoteControl: true,
    },
};
/** The website's OpenAPI example `active` for `POST /api/v1/licenses`. */
const overview = {
    schemaVersion: 1,
    status: 'active',
    display: { label: 'Business' },
    manageUrl: 'https://www.ptbk.io/cs/pricing/predplatne',
    generatedAt: '2026-11-18T20:00:00.000Z',
    refreshAfterSeconds: 900,
    enforcement: 'advisory',
    snapshot: { ...snapshot, generatedAt: '2026-11-18T20:00:00.000Z', grants: [grant] },
};
const email = 'ada.lovelace+work@example.test';

it('asks for the subject with the bearer secret and keeps known fields only, without status or plan name', async () => {
    let requested = '';
    const license = await api((url, init) => {
        requested = url;
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer server-only');
        expect(init?.redirect).toBe('manual');
        return Response.json({ ...snapshot, futureField: true });
    }).lookup({ subject }, signal);
    expect(requested).toBe(`https://www.ptbk.io/api/v1/licenses?subject=${subject}`);
    expect(license).toEqual({
        status: null,
        label: null,
        generatedAt: snapshot.generatedAt,
        refreshAfterSeconds: 900,
        manageUrl: snapshot.manageUrl,
        snapshot,
    });
});

it('asks for an address by POST with only that address, and reads status, label and snapshot', async () => {
    let request: { url: string; init: RequestInit | undefined } | null = null;
    const license = await api((url, init) => {
        request = { url, init };
        return Response.json({ ...overview, futureField: { nested: true }, display: { label: 'Business', x: 1 } });
    }).lookup({ email }, signal);
    expect(request).toMatchObject({ url: 'https://www.ptbk.io/api/v1/licenses', init: { method: 'POST' } });
    const sent = (request as unknown as { init: RequestInit }).init;
    expect(new Headers(sent.headers).get('authorization')).toBe('Bearer server-only');
    expect(new Headers(sent.headers).get('content-type')).toBe('application/json');
    expect(sent.redirect).toBe('manual');
    expect(JSON.parse(sent.body as string)).toEqual({ email });
    expect(license).toEqual({
        status: 'active',
        label: 'Business',
        generatedAt: overview.generatedAt,
        refreshAfterSeconds: 900,
        manageUrl: overview.manageUrl,
        snapshot: overview.snapshot,
    });
});

it('takes an unknown address as the website’s "none" without a snapshot', async () => {
    const none = { ...overview, status: 'none', display: { label: 'Bez aktivní licence' }, snapshot: null };
    await expect(api(() => Response.json(none)).lookup({ email }, signal)).resolves.toMatchObject({
        status: 'none',
        snapshot: null,
    });
});

it('rejects anything but a valid answer, with the reason only, so an outage is never "no licence"', async () => {
    for (const status of [400, 401, 404, 429, 503]) {
        for (const account of [{ subject }, { email }]) {
            await expect(
                api(() => Response.json({ error: 'x', code: 'license_account_backfill_required' }, { status })).lookup(
                    account,
                    signal,
                ),
            ).rejects.toMatchObject({ reason: String(status) });
        }
    }
    const invalid = [
        { ...overview, schemaVersion: 2 },
        { ...overview, status: 'paid' },
        { ...overview, enforcement: 'enforce' },
        { ...overview, refreshAfterSeconds: 30 },
        { ...overview, display: { label: '<b>Business</b>' } },
        { ...overview, display: {} },
        { ...overview, snapshot: { ...overview.snapshot, version: 2 } },
        { ...overview, manageUrl: 'https://evil.example/' },
        Object.fromEntries(Object.entries(overview).filter(([key]) => key !== 'snapshot')),
    ];
    for (const body of invalid) {
        await expect(api(() => Response.json(body)).lookup({ email }, signal)).rejects.toMatchObject({
            reason: 'invalid',
        });
    }
    await expect(api(() => new Response('{not json')).lookup({ email }, signal)).rejects.toMatchObject({
        reason: 'invalid',
    });
    await expect(api(() => Response.json({ ...snapshot, version: 2 })).lookup({ subject }, signal)).rejects.toThrow();
    const unreachable = createWebsiteLicenseHttpApi({
        websiteOrigin: 'https://www.ptbk.io',
        secret: 'server-only',
        fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    await expect(unreachable.lookup({ email }, signal)).rejects.toMatchObject({ reason: 'network' });
});

it('accepts a manage link anywhere on the configured website and nothing off it', async () => {
    const read = (manageUrl: string, websiteOrigin?: string) =>
        api(() => Response.json({ ...snapshot, manageUrl }), websiteOrigin).lookup({ subject }, signal);
    await expect(read('https://www.ptbk.io/en/pricing/subscription?tab=team')).resolves.toBeDefined();
    await expect(read('https://staging.ptbk.io/cs/predplatne', 'https://staging.ptbk.io')).resolves.toBeDefined();
    for (const offSite of [
        'https://evil.example/cs/pricing/predplatne',
        'http://www.ptbk.io/cs/pricing/predplatne',
        'https://user:pass@www.ptbk.io/cs',
        'https://www.ptbk.io.evil.example/cs',
        'javascript:alert(1)',
    ]) {
        await expect(read(offSite)).rejects.toThrow();
    }
});

it('reads the website timestamps as it writes them, with offsets and microseconds', async () => {
    const license = await api(() =>
        Response.json({
            ...snapshot,
            grants: [
                {
                    id: '4408b4d6-6005-4b77-97eb-fdd67847ee94',
                    validFrom: '2026-11-13T17:13:19.123456+00:00',
                    validUntil: '2026-11-27T17:13:19.123456+01:00',
                    capabilities: {
                        engineProjects: 1,
                        specialists: 10,
                        controllingUsers: 5,
                        harnessInstances: null,
                        browserProfiles: 5,
                        remoteControl: true,
                    },
                },
            ],
        }),
    ).lookup({ subject }, signal);
    expect(license.snapshot?.grants).toHaveLength(1);
});
