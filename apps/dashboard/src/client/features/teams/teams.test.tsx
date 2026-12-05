import { createFormatters } from '@ptbk/ui';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { apiRoutes, type TeamView } from '../../../shared/api/routes';
import { teamNameSchema } from '../../../shared/team-name';
import { expectNoAxeViolations } from '../../testing/axe';
import {
    AUTHENTICATION_OPTIONS,
    AUTHENTICATION_RESPONSE,
    ENGINE_ID,
    engineView,
    NOW,
    REGISTRATION_OPTIONS,
    session,
} from '../../testing/fixtures';
import { renderApp } from '../../testing/render-app';
import { ok, problem, type ScriptedApi } from '../../testing/scripted-api';
import { CONTINUE_DELAY_MS } from './invite-page';
import { parseJoinedSearch } from './joined-search';

const TEAM_ID = 'tttttttttttttttttttttttttt';
const OTHER_TEAM = 'uuuuuuuuuuuuuuuuuuuuuuuuuu';
const ADMIN = session({
    permissions: [
        'org.read',
        'engine.read',
        'engine.link',
        'team.read',
        'team.leave',
        'team.manage',
        'team.delete',
        'team.members.manage',
        'org.members.read',
        'org.members.manage',
        'org.roles.manage',
        'org.leave',
    ],
});
const MEMBER = session({ permissions: ['org.read', 'engine.read', 'team.read', 'team.leave', 'org.leave'] });

/** What an org owner or admin holds on any team (ADR 0026). */
const MANAGER_ON_TEAM = [
    'team.read',
    'team.leave',
    'team.manage',
    'team.delete',
    'team.members.manage',
    'team.roles.manage',
    'team.engine.link',
    'team.usage.read',
    'team.people.pick',
];
const MEMBER_ON_TEAM = ['team.read', 'team.leave'];

function team(overrides: Partial<TeamView> = {}): TeamView {
    return {
        teamId: TEAM_ID,
        name: 'Northwind' as TeamView['name'],
        engineIds: [ENGINE_ID as TeamView['engineIds'][number]],
        role: 'member',
        permissions: MANAGER_ON_TEAM,
        memberCount: 3,
        isMember: true,
        createdAt: NOW,
        ...overrides,
    };
}

/** The team groups of the projects list, without the project rows inside them. */
function groupsOf(list: HTMLElement): HTMLElement[] {
    return within(list)
        .getAllByRole('listitem')
        .filter((item) => item.parentElement === list);
}

function person(email: string, role: 'owner' | 'admin' | 'member', userId: string) {
    return { userId, email, role, joinedAt: NOW };
}

const USAGE = {
    meters: [
        {
            meter: 'projects' as const,
            team: { value: 1, unreported: 0 },
            org: { value: 3, unreported: 0 },
            projects: [],
        },
        { meter: 'agents' as const, team: { value: 4, unreported: 0 }, org: { value: 9, unreported: 1 }, projects: [] },
        {
            meter: 'members' as const,
            team: { value: 3, unreported: 0 },
            org: { value: 7, unreported: 0 },
            projects: [],
        },
        { meter: 'people' as const, team: { value: 3, unreported: 0 }, org: { value: 7, unreported: 0 }, projects: [] },
    ],
    history: [],
};

function teamPage(api: ScriptedApi) {
    api.on(apiRoutes.listEngines, ok({ engines: [engineView()] }));
    api.on(apiRoutes.getTeamUsage, ok(USAGE));
    api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
    api.on(
        apiRoutes.getTeam,
        ok({
            team: team(),
            members: [
                {
                    ...person('ann@example.test', 'member', 'a1aaaaaaaaaaaaaaaaaaaaaaaa'),
                    teamRole: 'member' as const,
                    access: [{ engineId: ENGINE_ID as TeamView['engineIds'][number], access: 'approved' as const }],
                },
                {
                    ...person('bob@example.test', 'member', 'b1bbbbbbbbbbbbbbbbbbbbbbbb'),
                    teamRole: 'member' as const,
                    access: [{ engineId: ENGINE_ID as TeamView['engineIds'][number], access: 'waiting' as const }],
                },
                {
                    ...person('ada@example.test', 'owner', 'aaaaaaaaaaaaaaaaaaaaaaaaaa'),
                    teamRole: 'member' as const,
                    access: [{ engineId: ENGINE_ID as TeamView['engineIds'][number], access: 'none' as const }],
                },
            ],
            removing: [person('cy@example.test', 'member', 'c1cccccccccccccccccccccccc')],
            refused: [
                { ...person('dee@example.test', 'member', 'd1dddddddddddddddddddddddd'), outcome: 'refused-disabled' },
            ],
            invites: [
                {
                    inviteId: 'd1dddddddddddddddddddddddd',
                    email: 'dana@example.test',
                    role: 'admin' as const,
                    teamIds: [TEAM_ID],
                    createdAt: NOW,
                    expiresAt: NOW + 7 * 86_400_000,
                },
            ],
        }),
    );
}

describe('teams list', () => {
    it('is the landing page: teams with their engine status and Open for the teams one is in', async () => {
        const app = renderApp({
            path: '/',
            session: ADMIN,
            script: (api) => {
                api.on(apiRoutes.listEngines, ok({ engines: [engineView()] }));
                api.on(
                    apiRoutes.listTeams,
                    ok({
                        teams: [
                            team(),
                            team({
                                teamId: OTHER_TEAM,
                                name: 'Contoso' as TeamView['name'],
                                engineIds: [],
                                isMember: false,
                            }),
                        ],
                    }),
                );
                api.on(
                    apiRoutes.createAccessTicket,
                    ok({ url: `https://${ENGINE_ID}.engines.ptbk.test/auth/join#ticket`, expiresAt: NOW }),
                );
            },
        });
        expect(await screen.findByRole('heading', { name: 'Projects' })).toBeTruthy();
        expect(app.history.location.pathname).toBe('/engines');
        const list = await screen.findByRole('list', { name: 'Projects' });
        const [first, second] = groupsOf(list);
        if (first === undefined || second === undefined) throw new Error('two teams');
        expect(within(first).getByText('Online')).toBeTruthy();
        expect(within(second).getByText('No projects in this team yet.')).toBeTruthy();
        expect(within(second).queryByRole('button', { name: /Open/ })).toBeNull();
        await expectNoAxeViolations(app.container);
        await app.user.click(within(first).getByRole('button', { name: 'Open Northwind' }));
        await waitFor(() => {
            expect(app.navigations).toEqual([`https://${ENGINE_ID}.engines.ptbk.test/auth/join#ticket`]);
        });
    });

    it('offers Continue setup instead of Open for an engine whose setup is not finished', async () => {
        const base = engineView();
        const pending = engineView({
            status: 'setup-pending',
            heartbeat: base.heartbeat === null ? null : { ...base.heartbeat, setup: 'pending' },
        });
        const app = renderApp({
            path: '/',
            session: ADMIN,
            script: (api) => {
                api.on(apiRoutes.listEngines, ok({ engines: [pending] }));
                api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
            },
        });
        const list = await screen.findByRole('list', { name: 'Projects' });
        const [row] = groupsOf(list);
        if (row === undefined) throw new Error('one team');
        expect(await within(row).findByText('Setup not finished')).toBeTruthy();
        const link = within(row).getByRole('link', { name: 'Continue setup on project Northwind, in a new tab' });
        expect(link.getAttribute('href')).toBe(`https://${ENGINE_ID}.engines.ptbk.test/`);
        expect(within(row).queryByRole('button', { name: 'Open Northwind' })).toBeNull();
        await expectNoAxeViolations(app.container);
    });

    it('lists unused link codes with their expiry and revokes one after asking', async () => {
        const formatters = createFormatters('en');
        const format = (at: number) => formatters.formatDateTime(new Date(at));
        const code = { linkCodeId: 'k1kkkkkkkkkkkkkkkkkkkkkkkk', createdAt: NOW, expiresAt: NOW + 30 * 86_400_000 };
        const app = renderApp({
            path: '/engines',
            session: ADMIN,
            script: (api) => {
                api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
                api.once(apiRoutes.listLinkCodes, ok({ linkCodes: [code] }));
                api.on(apiRoutes.listLinkCodes, ok({ linkCodes: [] }));
                api.on(apiRoutes.cancelLinkCode, ok(undefined));
            },
        });
        const list = await screen.findByRole('list', { name: 'Unused link codes' });
        const created = format(code.createdAt);
        expect(within(list).getByText(`Created ${created}`)).toBeTruthy();
        expect(within(list).getByText(`Works until ${format(code.expiresAt)}`)).toBeTruthy();
        await expectNoAxeViolations(app.container);
        await app.user.click(
            within(list).getByRole('button', { name: `Actions for the link code created ${created}` }),
        );
        await app.user.click(screen.getByRole('menuitem', { name: 'Revoke code' }));
        const dialog = await screen.findByRole('dialog', { name: 'Revoke this link code?' });
        expect(app.api.callsTo(apiRoutes.cancelLinkCode)).toEqual([]);
        await app.user.click(within(dialog).getByRole('button', { name: 'Revoke code' }));
        expect(await screen.findByText('Link code revoked.')).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.cancelLinkCode)).toEqual([{ params: { linkCodeId: code.linkCodeId } }]);
        await waitFor(() => {
            expect(screen.queryByRole('list', { name: 'Unused link codes' })).toBeNull();
        });
    });

    it('shows no link codes to someone who cannot link engines', async () => {
        const app = renderApp({
            path: '/engines',
            session: MEMBER,
            script: (api) => {
                api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
            },
        });
        expect(await screen.findByRole('list', { name: 'Projects' })).toBeTruthy();
        expect(screen.queryByText('Unused link codes')).toBeNull();
        expect(app.api.callsTo(apiRoutes.listLinkCodes)).toEqual([]);
    });

    it('says why Open failed when the dashboard has no member key', async () => {
        const app = renderApp({
            path: '/teams',
            session: ADMIN,
            script: (api) => {
                api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
                api.on(apiRoutes.createAccessTicket, problem(503, 'unavailable'));
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Open Northwind' }));
        expect(await screen.findByText("Opening projects isn't available right now. Try again later.")).toBeTruthy();
        expect(app.navigations).toEqual([]);
    });

    it('starts a new project by creating its team and goes on to link the project', async () => {
        const app = renderApp({
            path: '/teams',
            session: ADMIN,
            script: (api) => {
                api.on(apiRoutes.createTeam, ({ body }) => {
                    const created = team({ name: teamNameSchema.parse(body.name), engineIds: [], memberCount: 1 });
                    api.on(apiRoutes.listTeams, ok({ teams: [created] }));
                    api.on(
                        apiRoutes.getTeam,
                        ok({ team: created, members: [], removing: [], refused: [], invites: [] }),
                    );
                    return ok({ team: created });
                });
                api.on(
                    apiRoutes.teamLinkEligibility,
                    ok({
                        eligibility: 'engine-limit',
                        linkCodeTtlS: 2_592_000,
                        installGuideUrl: 'https://docs.example.test/install',
                    }),
                );
            },
        });
        expect(await screen.findByRole('heading', { name: 'No projects yet' })).toBeTruthy();
        await app.user.click(screen.getByRole('button', { name: 'New project' }));
        const dialog = screen.getByRole('dialog', { name: 'New project' });
        const name = within(dialog).getByLabelText<HTMLInputElement>('Team name');
        expect(name.value).toMatch(/^project-2026-10-(19|20|21)$/);
        const suggested = name.value;
        await app.user.click(within(dialog).getByRole('button', { name: 'Create team' }));
        await waitFor(() => {
            expect(app.history.location.pathname).toBe('/engines/new');
        });
        expect(app.history.location.search).toContain(`team=${TEAM_ID}`);
        expect(app.api.callsTo(apiRoutes.createTeam)).toEqual([{ body: { name: suggested } }]);
        expect(await screen.findByRole('heading', { name: 'Link a project', level: 1 })).toBeTruthy();
        const breadcrumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
        expect((await within(breadcrumbs).findByRole('link', { name: suggested })).getAttribute('href')).toBe(
            `/teams/${TEAM_ID}`,
        );
    });

    it('shows the project name when the link flow is opened directly', async () => {
        renderApp({
            path: `/engines/new?team=${TEAM_ID}`,
            session: ADMIN,
            script: (api) => {
                api.on(
                    apiRoutes.getTeam,
                    ok({ team: team({ engineIds: [] }), members: [], removing: [], refused: [], invites: [] }),
                );
                api.on(
                    apiRoutes.linkEligibility,
                    ok({
                        eligibility: 'engine-limit',
                        linkCodeTtlS: 2_592_000,
                        installGuideUrl: 'https://docs.example.test/install',
                    }),
                );
            },
        });
        expect((await screen.findByRole('link', { name: 'Northwind' })).getAttribute('href')).toBe(`/teams/${TEAM_ID}`);
    });

    it('tells a member in no team whom to ask', async () => {
        renderApp({ path: '/teams', session: MEMBER });
        expect(await screen.findByRole('heading', { name: "You're not in a team yet" })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'New project' })).toBeNull();
        expect(screen.queryByRole('link', { name: 'People' })).toBeNull();
    });
});

describe('team page', () => {
    it('leads with Continue setup while its engine reports the setup unfinished', async () => {
        const base = engineView();
        renderApp({
            path: `/teams/${TEAM_ID}`,
            session: ADMIN,
            script: (api) => {
                teamPage(api);
                api.on(
                    apiRoutes.listEngines,
                    ok({
                        engines: [
                            engineView({
                                status: 'setup-pending',
                                heartbeat: base.heartbeat === null ? null : { ...base.heartbeat, setup: 'pending' },
                            }),
                        ],
                    }),
                );
            },
        });
        expect(await screen.findByText('Setup not finished')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Continue setup on project Northwind, in a new tab' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Open Northwind' })).toBeNull();
    });

    it('shows where each person stands, and invites more people to this team', async () => {
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: ADMIN,
            script: (api) => {
                teamPage(api);
                api.on(
                    apiRoutes.createInvites,
                    ok({ results: [{ email: 'eve@example.test', outcome: 'invited' as const }] }),
                );
            },
        });
        expect(await screen.findByRole('heading', { name: 'Northwind', level: 1 })).toBeTruthy();
        const people = screen.getByRole('region', { name: 'People' });
        for (const [email, state] of [
            ['ann@example.test', 'Has access'],
            ['bob@example.test', 'Waiting for approval'],
            ['ada@example.test', 'Not opened yet'],
            ['dana@example.test', 'Invited'],
            ['cy@example.test', 'Removing…'],
            ['dee@example.test', 'Still on a project'],
        ] as const) {
            const row = within(people).getByText(email).closest('li');
            expect(row === null ? null : within(row).getByText(state)).toBeTruthy();
        }
        await expectNoAxeViolations(app.container);

        await app.user.click(within(people).getByRole('button', { name: 'Invite people' }));
        const dialog = await screen.findByRole('dialog', { name: 'Invite people to the Northwind team' });
        const teamPicker = await within(dialog).findByRole('group', { name: 'Teams' });
        expect(within(teamPicker).getByRole('checkbox', { name: 'Northwind' })).toHaveProperty('checked', true);
        await app.user.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
        expect(within(dialog).getByText('Enter one or more email addresses.')).toBeTruthy();
        await app.user.type(within(dialog).getByLabelText('Email addresses'), 'eve@example.test, eve@example.test');
        await app.user.selectOptions(within(dialog).getByLabelText('Role in the organization'), 'admin');
        await app.user.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
        expect(await screen.findByText('Invitations sent: 1')).toBeTruthy();
        expect(screen.getByText(/what the projects have told the dashboard/)).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.createInvites)).toEqual([
            { body: { emails: ['eve@example.test'], role: 'admin', teamIds: [TEAM_ID] } },
        ]);
    });

    it('says in plain words when the plan has no room for more people', async () => {
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: ADMIN,
            script: (api) => {
                teamPage(api);
                api.on(apiRoutes.createInvites, problem(403, 'people-limit'));
            },
        });
        const people = await screen.findByRole('region', { name: 'People' });
        await app.user.click(within(people).getByRole('button', { name: 'Invite people' }));
        const dialog = await screen.findByRole('dialog', { name: 'Invite people to the Northwind team' });
        await app.user.type(await within(dialog).findByLabelText('Email addresses'), 'eve@example.test');
        await app.user.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
        expect(
            await screen.findByText(
                'Your plan’s limit on people is reached; pending invitations count too. To invite someone new, upgrade the plan or ask an owner to. Everyone already here keeps access.',
            ),
        ).toBeTruthy();
    });

    it('removes someone from the team, and lets one leave it', async () => {
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: ADMIN,
            script: (api) => {
                teamPage(api);
                api.on(apiRoutes.removeTeamMember, ok(undefined));
                api.on(apiRoutes.leaveTeam, ok(undefined));
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Actions for bob@example.test' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Remove from team' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove bob@example.test from the team?' });
        await app.user.click(within(confirm).getByRole('button', { name: 'Remove from team' }));
        expect(await screen.findByText('bob@example.test removed from the team')).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.removeTeamMember)).toEqual([
            { params: { teamId: TEAM_ID, userId: 'b1bbbbbbbbbbbbbbbbbbbbbbbb' } },
        ]);
        await app.user.click(screen.getByRole('button', { name: 'Actions for ada@example.test' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Leave team' }));
        const leave = await screen.findByRole('dialog', { name: 'Leave this team?' });
        await app.user.click(within(leave).getByRole('button', { name: 'Leave team' }));
        expect(await screen.findByText('You left the team')).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.leaveTeam)).toEqual([{ params: { teamId: TEAM_ID } }]);
        // Nobody can be removed from an invitation or a removal in progress here.
        expect(screen.queryByRole('button', { name: 'Actions for dana@example.test' })).toBeNull();
    });

    it('offers an admin no way to take an owner out of the team', async () => {
        renderApp({
            path: `/teams/${TEAM_ID}`,
            session: { ...ADMIN, activeOrg: { ...ADMIN.activeOrg, role: 'admin' } },
            script: (api) => {
                teamPage(api);
                api.on(
                    apiRoutes.getTeam,
                    ok({
                        team: team(),
                        members: [
                            {
                                ...person('bob@example.test', 'member', 'b1bbbbbbbbbbbbbbbbbbbbbbbb'),
                                teamRole: 'member' as const,
                                access: [
                                    {
                                        engineId: ENGINE_ID as TeamView['engineIds'][number],
                                        access: 'approved' as const,
                                    },
                                ],
                            },
                            {
                                ...person('eve@example.test', 'owner', 'e1eeeeeeeeeeeeeeeeeeeeeeee'),
                                teamRole: 'member' as const,
                                access: [
                                    {
                                        engineId: ENGINE_ID as TeamView['engineIds'][number],
                                        access: 'approved' as const,
                                    },
                                ],
                            },
                        ],
                        removing: [],
                        refused: [],
                        invites: [],
                    }),
                );
            },
        });
        expect(await screen.findByRole('button', { name: 'Actions for bob@example.test' })).toBeTruthy();
        expect(screen.getByText('eve@example.test')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Actions for eve@example.test' })).toBeNull();
    });

    it('renames the team and deletes it after naming it', async () => {
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: { ...ADMIN, steppedUpUntil: NOW + 60_000 },
            script: (api) => {
                teamPage(api);
                // Only an empty team can be deleted (ADR 0026).
                api.on(
                    apiRoutes.getTeam,
                    ok({ team: team({ engineIds: [] }), members: [], removing: [], refused: [], invites: [] }),
                );
                api.on(
                    apiRoutes.renameTeam,
                    ok({ team: team({ name: 'Northwind EU' as TeamView['name'], engineIds: [] }) }),
                );
                api.on(apiRoutes.deleteTeam, ok(undefined));
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Actions for Northwind' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Rename' }));
        const rename = await screen.findByRole('dialog', { name: 'Rename team' });
        await app.user.type(within(rename).getByLabelText('Team name'), ' EU');
        await app.user.click(within(rename).getByRole('button', { name: 'Save' }));
        await waitFor(() => {
            expect(app.api.callsTo(apiRoutes.renameTeam)).toEqual([
                { params: { teamId: TEAM_ID }, body: { name: 'Northwind EU' } },
            ]);
        });
        await app.user.click(screen.getByRole('button', { name: 'Actions for Northwind' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Delete team' }));
        const remove = await screen.findByRole('dialog', { name: 'Delete Northwind?' });
        await app.user.type(within(remove).getByRole('textbox'), 'Northwind');
        await app.user.click(within(remove).getByRole('button', { name: 'Delete team' }));
        await waitFor(() => {
            expect(app.history.location.pathname).toBe('/engines');
        });
        expect(await screen.findByText('Northwind deleted')).toBeTruthy();
    });

    it('offers no delete while the team still has a project', async () => {
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: { ...ADMIN, steppedUpUntil: NOW + 60_000 },
            script: teamPage,
        });
        await app.user.click(await screen.findByRole('button', { name: 'Actions for Northwind' }));
        expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();
        expect(screen.queryByRole('menuitem', { name: 'Delete team' })).toBeNull();
    });

    it('offers to link an engine to a team without one, and says when a team is gone', async () => {
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: ADMIN,
            script: (api) => {
                api.on(
                    apiRoutes.getTeam,
                    ok({ team: team({ engineIds: [] }), members: [], removing: [], refused: [], invites: [] }),
                );
                api.on(apiRoutes.getTeamUsage, ok(USAGE));
            },
        });
        const link = await screen.findByRole('link', { name: 'Link a project' });
        expect(link.getAttribute('href')).toBe(`/engines/new?team=${TEAM_ID}`);
        expect(screen.queryByText(/what the projects have told the dashboard/)).toBeNull();
        expect(screen.queryByRole('button', { name: /^Open/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Invite people' })).toBeTruthy();
        app.unmount();

        renderApp({
            path: `/teams/${OTHER_TEAM}`,
            session: MEMBER,
            script: (api) => api.on(apiRoutes.getTeam, problem(404, 'not-found')),
        });
        expect(await screen.findByRole('heading', { name: 'Team not found' })).toBeTruthy();
    });
});

describe('teams v2 (ADR 0026)', () => {
    const SECOND = 'b'.repeat(26) as TeamView['engineIds'][number];
    const TEAM_ADMIN_ON_TEAM = [
        ...MEMBER_ON_TEAM,
        'team.members.manage',
        'team.engine.link',
        'team.usage.read',
        'team.people.pick',
    ];
    const twoProjects = team({ engineIds: [ENGINE_ID as TeamView['engineIds'][number], SECOND] });
    const access = (first: 'none' | 'waiting' | 'approved', second: 'none' | 'waiting' | 'approved') => [
        { engineId: ENGINE_ID as TeamView['engineIds'][number], access: first },
        { engineId: SECOND, access: second },
    ];

    function departmentPage(api: ScriptedApi, view: TeamView = twoProjects) {
        api.on(
            apiRoutes.listEngines,
            ok({
                engines: [
                    engineView({ label: 'Marketing site' as never }),
                    engineView({ engineId: SECOND, label: null }),
                ],
            }),
        );
        api.on(apiRoutes.listTeams, ok({ teams: [view] }));
        api.on(apiRoutes.getTeamUsage, ok(USAGE));
        api.on(
            apiRoutes.getTeam,
            ok({
                team: view,
                members: [
                    {
                        ...person('ann@example.test', 'member', 'a1aaaaaaaaaaaaaaaaaaaaaaaa'),
                        teamRole: 'admin' as const,
                        access: access('approved', 'approved'),
                    },
                    {
                        ...person('bob@example.test', 'member', 'b1bbbbbbbbbbbbbbbbbbbbbbbb'),
                        teamRole: 'member' as const,
                        access: access('approved', 'none'),
                    },
                    {
                        ...person('eve@example.test', 'admin', 'e1eeeeeeeeeeeeeeeeeeeeeeee'),
                        teamRole: 'member' as const,
                        access: access('waiting', 'approved'),
                    },
                ],
                removing: [],
                refused: [],
                invites: [],
            }),
        );
    }

    it('lists a team’s projects by their own names, people across them, and the team’s share of usage', async () => {
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: ADMIN,
            script: (api) => {
                departmentPage(api);
            },
        });
        expect(await screen.findByRole('heading', { name: 'Northwind', level: 1 })).toBeTruthy();
        const projects = screen.getByRole('region', { name: 'Projects' });
        expect(within(projects).getByRole('link', { name: 'Marketing site' })).toBeTruthy();
        expect(within(projects).getByRole('link', { name: `${SECOND}.engines.ptbk.test` })).toBeTruthy();
        expect(within(projects).getAllByRole('button', { name: /^Open/ })).toHaveLength(2);
        expect(screen.getByText('Team admin')).toBeTruthy();
        expect(screen.getByText('Access to 1 of 2')).toBeTruthy();
        expect(screen.getAllByText('Waiting for approval')).toHaveLength(1);
        const usage = await screen.findByRole('region', { name: 'Usage' });
        expect(within(usage).getByText('of 9 in the organization')).toBeTruthy();
        await expectNoAxeViolations(app.container);
    });

    it('lets an org manager appoint and demote team admins, and add people already in the organization', async () => {
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: ADMIN,
            script: (api) => {
                departmentPage(api);
                api.on(apiRoutes.setTeamMemberRole, ok(undefined));
                api.on(apiRoutes.addTeamMember, ok(undefined));
                api.on(
                    apiRoutes.listTeamPeople,
                    ok({ people: [{ userId: 'c1cccccccccccccccccccccccc', email: 'cy@example.test' }] }),
                );
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Actions for bob@example.test' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Make team admin' }));
        expect(await screen.findByText('bob@example.test is now a team admin')).toBeTruthy();
        await app.user.click(screen.getByRole('button', { name: 'Actions for ann@example.test' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Remove team admin' }));
        await waitFor(() => {
            expect(app.api.callsTo(apiRoutes.setTeamMemberRole)).toEqual([
                { params: { teamId: TEAM_ID, userId: 'b1bbbbbbbbbbbbbbbbbbbbbbbb' }, body: { role: 'admin' } },
                { params: { teamId: TEAM_ID, userId: 'a1aaaaaaaaaaaaaaaaaaaaaaaa' }, body: { role: 'member' } },
            ]);
        });

        await app.user.click(screen.getByRole('button', { name: 'Add people' }));
        const dialog = await screen.findByRole('dialog', { name: 'Add people to Northwind' });
        await app.user.click(await within(dialog).findByRole('button', { name: 'Add to team' }));
        expect(within(dialog).getByRole('alert').textContent).toBe('Choose at least one person.');
        await app.user.click(within(dialog).getByLabelText('cy@example.test'));
        await app.user.click(within(dialog).getByRole('button', { name: 'Add to team' }));
        expect(await screen.findByText('Added to the team: 1')).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.addTeamMember)).toEqual([
            { params: { teamId: TEAM_ID }, body: { userId: 'c1cccccccccccccccccccccccc' } },
        ]);
    });

    it('shows a team admin only what they may do on their team', async () => {
        const led = { ...twoProjects, role: 'admin' as const, permissions: TEAM_ADMIN_ON_TEAM };
        const app = renderApp({
            path: `/teams/${TEAM_ID}`,
            session: MEMBER,
            script: (api) => {
                departmentPage(api, led);
            },
        });
        expect(await screen.findByRole('heading', { name: 'Northwind', level: 1 })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Add people' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Link a project' }).getAttribute('href')).toBe(
            `/engines/new?team=${TEAM_ID}`,
        );
        expect(await screen.findByRole('region', { name: 'Usage' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Actions for Northwind' })).toBeNull();

        await app.user.click(screen.getByRole('button', { name: 'Actions for bob@example.test' }));
        expect(screen.getByRole('menuitem', { name: 'Remove from team' })).toBeTruthy();
        expect(screen.queryByRole('menuitem', { name: 'Make team admin' })).toBeNull();
        await app.user.keyboard('{Escape}');
        // An org admin is out of a team admin's reach (ADR 0026).
        expect(screen.queryByRole('button', { name: 'Actions for eve@example.test' })).toBeNull();
    });

    it('lets a team admin link a project into their team through the team’s own routes', async () => {
        const led = { ...team({ engineIds: [] }), role: 'admin' as const, permissions: TEAM_ADMIN_ON_TEAM };
        const app = renderApp({
            path: `/engines/new?team=${TEAM_ID}`,
            session: MEMBER,
            script: (api) => {
                api.on(apiRoutes.getTeam, ok({ team: led, members: [], removing: [], refused: [], invites: [] }));
                api.on(
                    apiRoutes.teamLinkEligibility,
                    ok({
                        eligibility: 'engine-limit',
                        linkCodeTtlS: 2_592_000,
                        installGuideUrl: 'https://docs.example.test/install',
                    }),
                );
            },
        });
        expect(await screen.findByRole('heading', { name: 'Link a project', level: 1 })).toBeTruthy();
        await waitFor(() => {
            expect(app.api.callsTo(apiRoutes.teamLinkEligibility)).toEqual([{ params: { teamId: TEAM_ID } }]);
        });
        expect(app.api.callsTo(apiRoutes.linkEligibility)).toEqual([]);
        expect(screen.queryByText(/isn’t allowed|not allowed/)).toBeNull();
    });
});

describe('people page', () => {
    function people(api: ScriptedApi) {
        api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
        api.on(
            apiRoutes.listOrgMembers,
            ok({
                members: [
                    { ...person('ada@example.test', 'owner', 'aaaaaaaaaaaaaaaaaaaaaaaaaa'), teamIds: [TEAM_ID] },
                    { ...person('bob@example.test', 'member', 'b1bbbbbbbbbbbbbbbbbbbbbbbb'), teamIds: [] },
                ],
                invites: [
                    {
                        inviteId: 'd1dddddddddddddddddddddddd',
                        email: 'dana@example.test',
                        role: 'admin' as const,
                        teamIds: [],
                        createdAt: NOW,
                        expiresAt: NOW + 86_400_000,
                    },
                ],
            }),
        );
    }

    it('lists people with roles and teams, changes a role, and keeps the last owner', async () => {
        const app = renderApp({
            path: '/people',
            session: ADMIN,
            script: (api) => {
                people(api);
                api.once(apiRoutes.changeOrgRole, ok(undefined), problem(409, 'last-owner'));
            },
        });
        expect(await screen.findByText('Northwind')).toBeTruthy();
        expect(screen.getByText('No teams')).toBeTruthy();
        await expectNoAxeViolations(app.container);
        await app.user.click(screen.getByRole('button', { name: 'Actions for bob@example.test' }));
        await app.user.click(screen.getByRole('menuitemradio', { name: 'Admin' }));
        expect(await screen.findByText('bob@example.test is now Admin')).toBeTruthy();
        await app.user.click(screen.getByRole('button', { name: 'Actions for ada@example.test' }));
        await app.user.click(screen.getByRole('menuitemradio', { name: 'Member' }));
        expect(await screen.findByText('The organization needs at least one owner.')).toBeTruthy();
    });

    it.each([
        [false, 'Already in the organization: 1'],
        [true, 'Added to the selected teams: 1'],
    ] as const)('reports what happened for an existing member when a team is selected: %s', async (select, message) => {
        const app = renderApp({
            path: '/people',
            session: ADMIN,
            script: (api) => {
                people(api);
                api.on(apiRoutes.createInvites, ok({ results: [{ email: 'bob@example.test', outcome: 'added' }] }));
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Invite people' }));
        const dialog = screen.getByRole('dialog', { name: 'Invite people' });
        if (select) {
            await app.user.click(await within(dialog).findByRole('checkbox', { name: 'Northwind' }));
        }
        await app.user.type(within(dialog).getByLabelText('Email addresses'), 'bob@example.test');
        await app.user.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
        expect(await screen.findByText(message)).toBeTruthy();
    });

    it('removes someone from the organization, and resends and revokes invitations', async () => {
        const app = renderApp({
            path: '/people',
            session: ADMIN,
            script: (api) => {
                people(api);
                api.on(apiRoutes.removeOrgMember, ok(undefined));
                api.on(apiRoutes.resendInvite, ok(undefined));
                api.on(apiRoutes.revokeInvite, ok(undefined));
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Actions for bob@example.test' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Remove from organization' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove bob@example.test?' });
        await app.user.click(within(confirm).getByRole('button', { name: 'Remove from organization' }));
        expect(await screen.findByText('bob@example.test removed')).toBeTruthy();
        await app.user.click(screen.getByRole('button', { name: 'Actions for dana@example.test' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Resend invitation' }));
        expect(await screen.findByText('Invitation sent again to dana@example.test')).toBeTruthy();
        await app.user.click(screen.getByRole('button', { name: 'Actions for dana@example.test' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Revoke invitation' }));
        expect(await screen.findByText('Invitation for dana@example.test revoked')).toBeTruthy();
    });

    it('is for owners and admins only', async () => {
        renderApp({ path: '/people', session: MEMBER });
        expect(await screen.findByText("Only owners and admins see the organization's people.")).toBeTruthy();
    });
});

describe('invitation page', () => {
    const TOKEN = 'T'.repeat(43);
    const ORG_ID = 'cccccccccccccccccccccccccc';
    const JOINER = session({ permissions: MEMBER.activeOrg.permissions });
    const ENGINE_URL = 'https://northwind.engines.ptbk.test/auth/join#ticket';
    const preview = (api: ScriptedApi, overrides: { readonly hasAccount?: boolean; readonly email?: string } = {}) =>
        api.on(
            apiRoutes.previewInvite,
            ok({
                orgName: 'Acme',
                teamNames: ['Northwind' as TeamView['name']],
                email: overrides.email ?? 'ada@example.test',
                expiresAt: NOW,
                hasAccount: overrides.hasAccount ?? false,
            }),
        );
    const joinedWith = (teams: readonly TeamView[]) => (api: ScriptedApi) => {
        api.on(apiRoutes.listTeams, ok({ teams: [...teams] }));
        api.on(apiRoutes.createAccessTicket, ok({ url: ENGINE_URL, expiresAt: NOW + 15 * 60_000 }));
    };

    it('lets someone new join in one step, then explains the engine passkey and goes on to the engine', async () => {
        const app = renderApp({
            path: `/invites#${TOKEN}`,
            script: (api) => {
                preview(api);
                api.on(apiRoutes.inviteJoinOptions, ok({ options: REGISTRATION_OPTIONS }));
                api.on(
                    apiRoutes.inviteJoinVerify,
                    ok({ session: JOINER, joined: { orgId: ORG_ID, teamIds: [TEAM_ID] } }),
                );
                joinedWith([team()])(api);
            },
        });
        expect(await screen.findByRole('heading', { name: 'Join Acme' })).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Teams' })).toBeTruthy();
        expect(screen.getByText('Northwind')).toBeTruthy();
        expect(app.history.location.hash).toBe('');
        expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
        await expectNoAxeViolations(app.container);

        await app.user.click(screen.getByRole('button', { name: 'Join Acme' }));
        expect(await screen.findByRole('heading', { name: "You're in" })).toBeTruthy();
        expect(
            screen.getByText('Next, confirm a passkey for the project itself: it has its own secure address.'),
        ).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.inviteJoinOptions)).toEqual([{ body: { token: TOKEN } }]);
        expect(app.passkeys.register).toHaveBeenCalledWith(REGISTRATION_OPTIONS, expect.any(AbortSignal));
        // Someone new has no passkey to pick: the one button only ever registers.
        expect(app.passkeys.authenticate).not.toHaveBeenCalled();
        expect(app.api.callsTo(apiRoutes.signinOptions)).toEqual([]);
        await waitFor(
            () => {
                expect(app.navigations).toEqual([ENGINE_URL]);
            },
            { timeout: CONTINUE_DELAY_MS + 2000 },
        );
        expect(app.api.callsTo(apiRoutes.createAccessTicket)).toEqual([
            { params: { teamId: TEAM_ID, engineId: ENGINE_ID } },
        ]);
    });

    it('signs an existing account in and joins, and lists several engines to open', async () => {
        const second = team({ teamId: OTHER_TEAM, name: 'Contoso' as TeamView['name'] });
        const app = renderApp({
            path: `/invites#${TOKEN}`,
            script: (api) => {
                preview(api, { hasAccount: true });
                api.on(apiRoutes.signinOptions, ok({ options: AUTHENTICATION_OPTIONS }));
                api.on(
                    apiRoutes.inviteSigninVerify,
                    ok({ session: JOINER, joined: { orgId: ORG_ID, teamIds: [TEAM_ID, OTHER_TEAM] } }),
                );
                joinedWith([team(), second])(api);
            },
        });
        expect(
            await screen.findByText(
                "You already have a Promptbook account for ada@example.test. Sign in with your passkey and you're in.",
            ),
        ).toBeTruthy();
        expect(screen.getByText('No passkey on this device?')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Email me a link' })).toBeTruthy();
        await app.user.click(screen.getByRole('button', { name: 'Sign in and join' }));
        expect(await screen.findByRole('button', { name: 'Open Contoso' })).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.inviteSigninVerify)).toEqual([
            { body: { token: TOKEN, response: AUTHENTICATION_RESPONSE } },
        ]);
        await app.user.click(screen.getByRole('button', { name: 'Open Northwind' }));
        await waitFor(() => {
            expect(app.navigations).toEqual([ENGINE_URL]);
        });
    });

    it('finds the invitation from its cookie after a reload, and switches to sign-in when the address has an account', async () => {
        const app = renderApp({
            path: '/invites',
            script: (api) => {
                api.once(
                    apiRoutes.previewInvite,
                    ok({ orgName: null, teamNames: [], email: 'ada@example.test', expiresAt: NOW, hasAccount: false }),
                );
                preview(api, { hasAccount: true });
                api.on(apiRoutes.inviteJoinOptions, problem(409, 'account-exists'));
            },
        });
        expect(await screen.findByRole('heading', { name: 'Join your colleagues on Promptbook' })).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.previewInvite)).toEqual([{ body: {} }]);
        await app.user.click(screen.getByRole('button', { name: 'Join' }));
        expect(await screen.findByRole('button', { name: 'Sign in and join' })).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.inviteJoinOptions)).toEqual([{ body: {} }]);
    });

    it('explains a passkey of another account and a cancelled prompt, with a retry', async () => {
        const app = renderApp({
            path: `/invites#${TOKEN}`,
            script: (api) => {
                preview(api, { hasAccount: true });
                api.on(apiRoutes.signinOptions, ok({ options: AUTHENTICATION_OPTIONS }));
                api.on(apiRoutes.inviteSigninVerify, problem(403, 'email-mismatch'));
            },
        });
        app.passkeys.failNext('cancelled');
        await app.user.click(await screen.findByRole('button', { name: 'Sign in and join' }));
        expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
        // The way out sits in the failure itself, and only there.
        expect(within(screen.getByRole('alert')).getByRole('button', { name: 'Email me a link' })).toBeTruthy();
        expect(screen.getAllByRole('button', { name: 'Email me a link' })).toHaveLength(1);
        await app.user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText(/That passkey belongs to a different account/)).toBeTruthy();
    });

    it('emails a link to add a passkey on a device without one, never through the invitation itself', async () => {
        const app = renderApp({
            path: `/invites#${TOKEN}`,
            script: (api) => {
                preview(api, { hasAccount: true });
                api.on(apiRoutes.recoveryRequest, ok({ accepted: true as const }));
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Email me a link' }));
        expect(await screen.findByText('Check your inbox at ada@example.test')).toBeTruthy();
        expect(
            screen.getByText('Open the link on this device and add a passkey here. Your invitation will be waiting.'),
        ).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Sign in and join' })).toBeNull();
        expect(app.api.callsTo(apiRoutes.recoveryRequest)).toEqual([
            { body: { email: 'ada@example.test', context: { kind: 'invite' } } },
        ]);
        expect(app.passkeys.authenticate).not.toHaveBeenCalled();
        await expectNoAxeViolations(app.container);
    });

    it('accepts for a signed-in person, and lands on the dashboard when no engine is set up yet', async () => {
        const app = renderApp({
            path: `/invites#${TOKEN}`,
            session: MEMBER,
            script: (api) => {
                preview(api);
                api.on(apiRoutes.acceptInvite, ok({ orgId: ORG_ID, teamIds: [TEAM_ID] }));
                api.on(apiRoutes.setActiveOrg, ok(MEMBER));
                joinedWith([team({ engineIds: [] })])(api);
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Join Acme' }));
        expect(await screen.findByText(/No project is set up for you yet/)).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.setActiveOrg)).toEqual([{ body: { orgId: ORG_ID } }]);
        // The token is spent: asking again would flash "no longer valid".
        expect(app.api.callsTo(apiRoutes.previewInvite)).toHaveLength(1);
        expect(app.navigations).toEqual([]);
    });

    it('offers to sign out here when signed in as someone else, then joins as the invited address', async () => {
        const app = renderApp({
            path: `/invites#${TOKEN}`,
            session: MEMBER,
            script: (api) => {
                preview(api, { email: 'eve@example.test' });
                api.on(apiRoutes.signout, ok({}));
            },
        });
        expect(
            await screen.findByText("This invitation is for eve@example.test. You're signed in as ada@example.test."),
        ).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByRole('link', { name: 'Stay signed in as ada@example.test' }).getAttribute('href')).toBe('/');
        expect(screen.queryByRole('button', { name: 'Join Acme' })).toBeNull();
        await expectNoAxeViolations(app.container);
        await app.user.click(screen.getByRole('button', { name: 'Continue as eve@example.test' }));
        expect(await screen.findByRole('button', { name: 'Join Acme' })).toBeTruthy();
        expect(app.history.location.pathname).toBe('/invites');
        expect(app.api.callsTo(apiRoutes.acceptInvite)).toEqual([]);
    });

    it('lets someone signed in as another account stay as they are', async () => {
        const app = renderApp({
            path: `/invites#${TOKEN}`,
            session: MEMBER,
            script: (api) => {
                preview(api, { email: 'eve@example.test' });
                api.on(apiRoutes.listEngines, ok({ engines: [] }));
                api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
            },
        });
        await app.user.click(await screen.findByRole('link', { name: 'Stay signed in as ada@example.test' }));
        expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.signout)).toEqual([]);
    });

    it('explains an invitation that no longer works', async () => {
        const app = renderApp({
            path: `/invites#${TOKEN}`,
            session: MEMBER,
            script: (api) => {
                preview(api);
                api.once(apiRoutes.acceptInvite, problem(404, 'invite-invalid'));
            },
        });
        await app.user.click(await screen.findByRole('button', { name: 'Join Acme' }));
        expect(await screen.findAllByText(/no longer valid/)).toBeTruthy();
        app.unmount();

        renderApp({
            path: '/invites',
            session: MEMBER,
            script: (api) => api.on(apiRoutes.previewInvite, problem(404, 'not-found')),
        });
        expect(await screen.findByText(/no longer valid/)).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toBeTruthy();
    });
});

describe('invitations offered after sign-in', () => {
    const INVITE_ID = 'iiiiiiiiiiiiiiiiiiiiiiiiii';
    const ORG_ID = 'cccccccccccccccccccccccccc';
    const ENGINE_URL = 'https://northwind.engines.ptbk.test/auth/join#ticket';
    const offer = {
        inviteId: INVITE_ID,
        orgName: 'Acme',
        inviterEmail: 'boss@example.test',
        teamNames: ['Northwind' as TeamView['name']],
        expiresAt: NOW + 86_400_000,
    };

    it('shows a pending invitation on home and joins it, then goes on to its engine', async () => {
        const app = renderApp({
            path: '/',
            session: MEMBER,
            script: (api) => {
                api.on(apiRoutes.listEngines, ok({ engines: [] }));
                api.once(apiRoutes.listTeams, ok({ teams: [] }));
                api.once(apiRoutes.listInviteOffers, ok({ offers: [offer] }));
                api.on(apiRoutes.acceptInviteOffer, ok({ orgId: ORG_ID, teamIds: [TEAM_ID] }));
                api.on(apiRoutes.setActiveOrg, ok(MEMBER));
                api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
                api.on(apiRoutes.createAccessTicket, ok({ url: ENGINE_URL, expiresAt: NOW + 15 * 60_000 }));
            },
        });
        const offers = await screen.findByRole('list', { name: 'Invitations' });
        expect(within(offers).getByText("You're invited to Acme by boss@example.test")).toBeTruthy();
        expect(within(offers).getByText('Teams: Northwind')).toBeTruthy();
        expect(await screen.findByRole('heading', { name: "You're not in a team yet" })).toBeTruthy();
        await expectNoAxeViolations(app.container);

        await app.user.click(within(offers).getByRole('button', { name: 'Join' }));
        expect(await screen.findByRole('heading', { name: "You're in" })).toBeTruthy();
        expect(app.history.location.pathname).toBe('/joined');
        expect(app.api.callsTo(apiRoutes.acceptInviteOffer)).toEqual([{ params: { inviteId: INVITE_ID } }]);
        expect(app.api.callsTo(apiRoutes.setActiveOrg)).toEqual([{ body: { orgId: ORG_ID } }]);
        await waitFor(
            () => {
                expect(app.navigations).toEqual([ENGINE_URL]);
            },
            { timeout: CONTINUE_DELAY_MS + 2000 },
        );
    });

    it('names whoever invited to an unnamed organization, and says when an invitation went away', async () => {
        const app = renderApp({
            path: '/',
            session: MEMBER,
            script: (api) => {
                api.on(apiRoutes.listEngines, ok({ engines: [] }));
                api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
                api.once(
                    apiRoutes.listInviteOffers,
                    ok({
                        offers: [
                            { ...offer, orgName: null, teamNames: [] },
                            { ...offer, inviteId: 'jjjjjjjjjjjjjjjjjjjjjjjjjj', inviterEmail: null },
                        ],
                    }),
                );
                api.on(apiRoutes.acceptInviteOffer, problem(404, 'invite-invalid'));
                api.on(apiRoutes.listInviteOffers, ok({ offers: [] }));
            },
        });
        const offers = await screen.findByRole('list', { name: 'Invitations' });
        expect(within(offers).getByText('boss@example.test invited you to join them on Promptbook')).toBeTruthy();
        expect(within(offers).getByText("You're invited to Acme on Promptbook.")).toBeTruthy();
        const [first] = within(offers).getAllByRole('button', { name: 'Join' });
        if (first === undefined) throw new Error('an offer');
        await app.user.click(first);
        expect(await screen.findByText('This invitation is no longer valid.')).toBeTruthy();
        await waitFor(() => {
            expect(screen.queryByRole('list', { name: 'Invitations' })).toBeNull();
        });
        expect(app.history.location.pathname).toBe('/engines');
    });

    it('shows nothing while there is no invitation', async () => {
        const app = renderApp({
            path: '/',
            session: MEMBER,
            script: (api) => {
                api.on(apiRoutes.listEngines, ok({ engines: [] }));
                api.on(apiRoutes.listTeams, ok({ teams: [team()] }));
                api.on(apiRoutes.listInviteOffers, ok({ offers: [] }));
            },
        });
        expect(await screen.findByRole('button', { name: 'Open Northwind' })).toBeTruthy();
        expect(app.api.callsTo(apiRoutes.listInviteOffers)).toHaveLength(1);
        expect(screen.queryByRole('list', { name: 'Invitations' })).toBeNull();
    });

    it('keeps only well-formed team IDs from the address', () => {
        expect(parseJoinedSearch({ teams: [TEAM_ID, 'nope', 7] })).toEqual({ teams: [TEAM_ID] });
        expect(parseJoinedSearch({ teams: TEAM_ID })).toEqual({ teams: [] });
        expect(parseJoinedSearch({})).toEqual({ teams: [] });
    });
});
