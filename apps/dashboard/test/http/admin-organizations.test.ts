import { describe, expect, it } from 'vitest';

import type { OrgId } from '../../src/domain/ids';
import { utcDay } from '../../src/domain/usage/usage-day';
import type { AdminOrganizationDetail, AdminOrganizationPage } from '../../src/shared/api/admin-organizations';
import type { SessionView } from '../../src/shared/api/routes';
import {
    createAuthHarness,
    type AuthHarness,
    type TestBrowser,
    type TestResponse,
} from '../../src/testing/auth-harness';
import { problemCode, signUp, uniqueEmail } from '../../src/testing/auth-flows';
import { createMemoryAuthStore } from '../../src/testing/memory-auth-store';
import { createMemoryBillingStore } from '../../src/testing/memory-billing-store';
import { createMemoryRegistrationStores } from '../../src/testing/memory-registration-store';

const LIST = '/api/admin/organizations';

function setup() {
    const store = createMemoryAuthStore();
    const harness = createAuthHarness({
        store,
        billingStore: createMemoryBillingStore({ org: (orgId) => store.state.orgs.get(orgId) }),
        registration: createMemoryRegistrationStores({ orgExists: (orgId) => store.state.orgs.has(orgId) }),
    });
    let ips = 0;
    async function person(): Promise<{ browser: TestBrowser; email: string; orgId: OrgId }> {
        ips++;
        const browser = harness.browser({ ip: `203.0.113.${String(ips)}` });
        const email = uniqueEmail();
        await signUp(harness, browser, email);
        const session = (await browser.request('GET', '/api/session')).body as SessionView;
        return { browser, email, orgId: session.activeOrg.id as OrgId };
    }
    async function admin() {
        const staff = await person();
        const user = await store.accounts.findUserByEmail(staff.email);
        if (user === null) throw new Error('no such user');
        store.state.users.set(user.id, { ...user, platformRole: 'admin' });
        return staff;
    }
    return { harness, person, admin };
}

function expectProblem(response: TestResponse, status: number, code: string) {
    expect([response.status, problemCode(response)]).toEqual([status, code]);
}

async function overProjects(harness: AuthHarness, orgId: OrgId) {
    await harness.deps.metering.upsertMeterDays([
        {
            day: utcDay(harness.clock.nowMs()),
            orgId,
            scope: 'org',
            scopeId: orgId,
            meter: 'projects',
            value: 3,
            unreported: 0,
        },
    ]);
}

describe('the staff console over HTTP (D-44)', () => {
    it('refuses everyone but platform admins, organization owners included', async () => {
        const { harness, person } = setup();
        const owner = await person();
        expect((await owner.browser.request('POST', '/api/billing/checkout', { planId: 'starter' })).status).toBe(200);
        expectProblem(await owner.browser.request('GET', LIST), 403, 'forbidden');
        expectProblem(await owner.browser.request('GET', `${LIST}/${owner.orgId}`), 403, 'forbidden');
        const anonymous = harness.browser({ ip: '198.51.100.9' });
        expect((await anonymous.request('GET', LIST)).status).toBe(401);
        expect((await anonymous.request('GET', `${LIST}/${owner.orgId}`)).status).toBe(401);
    });

    it('lists organizations with their owners and who is over a limit, and shows one in detail', async () => {
        const { harness, person, admin } = setup();
        const owner = await person();
        expect((await owner.browser.request('POST', '/api/billing/checkout', { planId: 'starter' })).status).toBe(200);
        await overProjects(harness, owner.orgId);
        const staff = await admin();

        const all = (await staff.browser.request('GET', LIST)).body as AdminOrganizationPage;
        expect(all.total).toBe(2);
        const row = all.organizations.find((organization) => organization.orgId === owner.orgId);
        expect(row).toMatchObject({
            owners: [owner.email],
            plan: { id: 'starter' },
            overLimit: true,
        });
        expect(row?.meters.find((meter) => meter.meter === 'projects')).toMatchObject({
            value: 3,
            limit: 2,
            over: true,
        });

        const over = await staff.browser.request('GET', `${LIST}?filter=over-limit&sort=name`);
        expect((over.body as AdminOrganizationPage).organizations.map((o) => o.orgId)).toEqual([owner.orgId]);
        const found = await staff.browser.request('GET', `${LIST}?search=${encodeURIComponent(staff.email)}`);
        expect((found.body as AdminOrganizationPage).organizations.map((o) => o.orgId)).toEqual([staff.orgId]);

        const detail = await staff.browser.request('GET', `${LIST}/${owner.orgId}`);
        expect(detail.status).toBe(200);
        expect((detail.body as AdminOrganizationDetail).organization).toEqual(row);
        expect((detail.body as AdminOrganizationDetail).overLimitMode).toBe('block');
    });

    it('answers 404 for an unknown organization and 400 for input it does not know', async () => {
        const { admin } = setup();
        const staff = await admin();
        expectProblem(await staff.browser.request('GET', `${LIST}/${'z'.repeat(26)}`), 404, 'not-found');
        expect((await staff.browser.request('GET', `${LIST}/not-an-id`)).status).toBe(400);
        expect((await staff.browser.request('GET', `${LIST}?sort=revenue`)).status).toBe(400);
        expect((await staff.browser.request('GET', `${LIST}?cursor=-1`)).status).toBe(400);
        expect((await staff.browser.request('GET', `${LIST}?include=members`)).status).toBe(400);
    });
});
