import { EngineId } from '@ptbk/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
    adminOrganizationRoutes,
    type AdminMeterSummary,
    type AdminOrganization,
    type AdminOrganizationDetail,
} from '../../../../shared/api/admin-organizations';
import type { MeterId } from '../../../../shared/metering';
import { expectNoAxeViolations } from '../../../testing/axe';
import { session } from '../../../testing/fixtures';
import { renderApp } from '../../../testing/render-app';
import { ok, problem } from '../../../testing/scripted-api';

const ADMIN = session({ platformRole: 'admin' });
const ACME = 'aaaaaaaaaaaaaaaaaaaaaaaaaa';
const QUIET = 'bbbbbbbbbbbbbbbbbbbbbbbbbb';
const ENGINE = EngineId.parse('cccccccccccccccccccccccccc');

function meter(id: MeterId, overrides: Partial<AdminMeterSummary> = {}): AdminMeterSummary {
    return { meter: id, value: 0, unreported: 0, limit: null, over: false, drop: null, ...overrides };
}

function organization(overrides: Partial<AdminOrganization> = {}): AdminOrganization {
    return {
        orgId: ACME,
        kind: 'team',
        name: 'Acme',
        createdAt: Date.parse('2026-10-01T09:00:00Z'),
        owners: ['ops@acme.test', 'cfo@acme.test'],
        plan: { id: 'starter', name: { en: 'Starter', cs: 'Začátek' } },
        license: null,
        meters: [
            meter('projects', { value: 3, limit: 2, over: true }),
            meter('agents', { value: 14, unreported: 1, limit: 20 }),
            meter('members', { value: 2, drop: { from: 12, to: 2 } }),
            meter('people', { value: 4, limit: 10 }),
        ],
        overLimit: true,
        lastActiveDay: null,
        ...overrides,
    };
}

const QUIET_ORG = organization({
    orgId: QUIET,
    kind: 'personal',
    name: null,
    owners: [],
    plan: null,
    overLimit: false,
    meters: [meter('projects'), meter('agents'), meter('members'), meter('people', { value: 1 })],
});

function page(organizations: readonly AdminOrganization[], nextCursor: string | null = null) {
    return ok({ organizations: [...organizations], previousCursor: null, nextCursor, total: organizations.length });
}

describe('the staff organizations list (D-44)', () => {
    it('shows who is over a limit with their owners, plan and counts', async () => {
        const app = renderApp({
            path: '/admin/organizations',
            session: ADMIN,
            script: (api) => api.on(adminOrganizationRoutes.adminListOrganizations, page([organization(), QUIET_ORG])),
        });
        const table = within(await screen.findByRole('table', { name: 'Organizations' }));
        const acme = within((await table.findByRole('link', { name: 'Acme' })).closest('tr') as HTMLElement);
        expect(acme.getByText('ops@acme.test')).toBeTruthy();
        expect(acme.getByText('+1')).toBeTruthy();
        expect(acme.getByText('Starter')).toBeTruthy();
        expect(acme.getByText('3 of 2, over the limit')).toBeTruthy();
        expect(acme.getByText('14+ of 20')).toBeTruthy();
        expect(acme.getByText('Over limit')).toBeTruthy();
        expect(acme.getByText('Sudden drop')).toBeTruthy();
        const quiet = within(table.getByRole('link', { name: 'Personal' }).closest('tr') as HTMLElement);
        expect(quiet.getByText('No owner')).toBeTruthy();
        expect(quiet.getByText('Billing off')).toBeTruthy();
        expect(quiet.queryByText('Over limit')).toBeNull();
        expect(app.api.callsTo(adminOrganizationRoutes.adminListOrganizations)).toEqual([{ query: {} }]);
        await expectNoAxeViolations(app.container);
    });

    it('takes its filter, search and sort from the URL and sends them to the server', async () => {
        const app = renderApp({
            path: '/admin/organizations?over=1&q=acme&sort=bogus&cursor=x',
            session: ADMIN,
            script: (api) => api.on(adminOrganizationRoutes.adminListOrganizations, page([organization()])),
        });
        expect(await screen.findByRole('link', { name: 'Acme' })).toBeTruthy();
        expect(app.api.callsTo(adminOrganizationRoutes.adminListOrganizations)).toEqual([
            { query: { search: 'acme', filter: 'over-limit' } },
        ]);
        await app.user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'Name');
        await waitFor(() => {
            expect(app.api.callsTo(adminOrganizationRoutes.adminListOrganizations).at(-1)).toEqual({
                query: { search: 'acme', filter: 'over-limit', sort: 'name' },
            });
        });
    });

    it('searches after a pause in typing, and offers to show all when nothing matches', async () => {
        const app = renderApp({
            path: '/admin/organizations',
            session: ADMIN,
            script: (api) =>
                api.on(adminOrganizationRoutes.adminListOrganizations, (input) =>
                    input.query.search === undefined ? page([organization()]) : page([]),
                ),
        });
        await screen.findByRole('link', { name: 'Acme' });
        await app.user.type(screen.getByRole('searchbox', { name: 'Search name or owner email' }), 'nobody');
        expect(await screen.findByText('No organization matches', {}, { timeout: 3000 })).toBeTruthy();
        expect(app.api.callsTo(adminOrganizationRoutes.adminListOrganizations).at(-1)).toEqual({
            query: { search: 'nobody' },
        });
        await app.user.click(screen.getByRole('button', { name: 'Show all' }));
        expect(await screen.findByRole('link', { name: 'Acme' })).toBeTruthy();
    });

    it('pages with the server’s cursors', async () => {
        const app = renderApp({
            path: '/admin/organizations',
            session: ADMIN,
            script: (api) => api.on(adminOrganizationRoutes.adminListOrganizations, page([organization()], '50')),
        });
        await screen.findByRole('link', { name: 'Acme' });
        await app.user.click(screen.getByRole('button', { name: /next/i }));
        await waitFor(() => {
            expect(app.api.callsTo(adminOrganizationRoutes.adminListOrganizations).at(-1)).toEqual({
                query: { cursor: '50' },
            });
        });
    });

    it('offers a retry when the list cannot be loaded', async () => {
        renderApp({
            path: '/admin/organizations',
            session: ADMIN,
            script: (api) => api.on(adminOrganizationRoutes.adminListOrganizations, problem(500, 'internal')),
        });
        expect(await screen.findByText('The organizations could not be loaded.', {}, { timeout: 5000 })).toBeTruthy();
    });

    it('does not exist for anyone else, and asks the API for nothing', async () => {
        const app = renderApp({ path: '/admin/organizations', session: session() });
        expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
        expect(app.api.callsTo(adminOrganizationRoutes.adminListOrganizations)).toEqual([]);
    });

    it('is linked from the admin tools, with billing off too', async () => {
        const app = renderApp({ path: '/admin', session: { ...ADMIN, billingEnabled: false } });
        await app.user.click(await screen.findByRole('link', { name: 'Organizations' }));
        expect(await screen.findByRole('heading', { name: 'Organizations', level: 1 })).toBeTruthy();
    });
});

function detail(overrides: Partial<AdminOrganizationDetail> = {}): AdminOrganizationDetail {
    return {
        organization: organization({
            license: {
                status: 'active',
                label: 'Business',
                checkedAt: '2026-11-30T08:00:00.000Z',
                notice: 'exceeded',
                coverage: { engines: { used: 3, covered: 1, capacity: 1 }, people: { used: 4, limit: null } },
            },
        }),
        overLimitMode: 'warn',
        meters: [
            { meter: 'projects', limits: { org: 2, project: null }, projects: [] },
            {
                meter: 'agents',
                limits: { org: 20, project: 10 },
                projects: [{ engineId: ENGINE, label: 'Sales bots', value: 12, unreported: 0, over: true }],
            },
            {
                meter: 'members',
                limits: { org: null, project: null },
                projects: [{ engineId: ENGINE, label: 'Sales bots', value: 2, unreported: 0, over: false }],
            },
            { meter: 'people', limits: { org: 10, project: null }, projects: [] },
        ],
        history: [
            { day: '2026-11-30', meter: 'members', value: 12, unreported: 0, peak: 12 },
            { day: '2026-12-01', meter: 'members', value: 2, unreported: 0, peak: 12 },
        ],
        ...overrides,
    };
}

describe('one organization for staff (D-44)', () => {
    it('shows its plan, licence, readings against limits, projects and history', async () => {
        const app = renderApp({
            path: `/admin/organizations/${ACME}`,
            session: ADMIN,
            script: (api) => api.on(adminOrganizationRoutes.adminGetOrganization, ok(detail())),
        });
        expect(await screen.findByRole('heading', { name: 'Acme', level: 1 })).toBeTruthy();
        expect(screen.getByText('cfo@acme.test')).toBeTruthy();
        expect(screen.getByText(/Covers 1 of 3 projects/)).toBeTruthy();
        expect(screen.getByText('Only warns; nothing is refused')).toBeTruthy();
        const projects = within(screen.getByRole('link', { name: 'Sales bots' }).closest('tr') as HTMLElement);
        expect(projects.getByText('12 of 10, over the limit')).toBeTruthy();
        expect(screen.getByText('peak 12')).toBeTruthy();
        expect(app.api.callsTo(adminOrganizationRoutes.adminGetOrganization)).toContainEqual({
            params: { orgId: ACME },
        });
        await expectNoAxeViolations(app.container);
    });

    it('says so for an unknown organization', async () => {
        renderApp({
            path: `/admin/organizations/${QUIET}`,
            session: ADMIN,
            script: (api) => api.on(adminOrganizationRoutes.adminGetOrganization, problem(404, 'not-found')),
        });
        expect(await screen.findByText('No organization has this ID.')).toBeTruthy();
    });

    it('shows empty projects and history quietly', async () => {
        renderApp({
            path: `/admin/organizations/${QUIET}`,
            session: ADMIN,
            script: (api) =>
                api.on(
                    adminOrganizationRoutes.adminGetOrganization,
                    ok(
                        detail({
                            organization: QUIET_ORG,
                            overLimitMode: 'block',
                            meters: detail().meters.map((entry) => ({ ...entry, projects: [] })),
                            history: [],
                        }),
                    ),
                ),
        });
        expect(await screen.findByRole('heading', { name: 'Personal', level: 1 })).toBeTruthy();
        expect(screen.getByText('No project has reported yet.')).toBeTruthy();
        expect(screen.getByText('No history yet.')).toBeTruthy();
        expect(screen.getByText('New projects and invitations are refused')).toBeTruthy();
    });

    it('treats a malformed ID as a missing page', async () => {
        const app = renderApp({ path: '/admin/organizations/NOT-AN-ID', session: ADMIN });
        expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
        expect(app.api.callsTo(adminOrganizationRoutes.adminGetOrganization)).toEqual([]);
    });
});
