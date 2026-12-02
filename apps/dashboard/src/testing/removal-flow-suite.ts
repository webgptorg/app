import {
    heartbeatPath,
    LinkCode,
    ProblemDetails,
    REGISTER_PATH,
    UNLINK_NONCE_LIFETIME_MS,
    UNLINK_REQUEST_MAX_BYTES,
    UNLINK_SIGNATURE_HEADER,
    unlinkPath,
    utf8Encode,
    type EngineId,
} from '@ptbk/protocol';
import { beforeEach, describe, expect, it } from 'vitest';

import { cryptoRandom } from '../adapters/crypto-random';
import { newAdminAuditEntryId, newUserId } from '../domain/ids';
import type { EngineView, LinkCodeView, SessionView, TeamView } from '../shared/api/routes';
import type { AuthHarness, TestBrowser, TestResponse } from './auth-harness';
import { lastEmail, problemCode, requestOptions, signUp, uniqueEmail } from './auth-flows';
import type { StoredOrgAuditEntry } from './memory-registration-store';
import { createTestEngine, type TestEngine } from './test-engine';
import { signedHeartbeat } from './test-heartbeat';
import { signedUnlink, type SignedUnlink } from './test-unlink';

export interface RemovalFlowFixture {
    readonly harness: AuthHarness;
    /** The organization's `org_audit_log` rows, oldest first; no route reads them. */
    orgAudit(
        orgId: string,
    ): Promise<readonly Pick<StoredOrgAuditEntry, 'actorUserId' | 'actorKind' | 'action' | 'targetId'>[]>;
}

interface Person {
    readonly browser: TestBrowser;
    readonly email: string;
    readonly userId: string;
    readonly orgId: string;
}

interface Bell {
    readonly notifications: readonly {
        readonly kind: string;
        readonly variant: string | null;
        readonly project: { readonly engineId: string; readonly removedBy?: string | null } | null;
    }[];
}

const MINUTE_MS = 60_000;

/**
 * ADR 0028 over HTTP: Remove project in the dashboard, `ptbk unlink` from the server, the 403's `reason`, and the
 * tombstone that keeps a removed identity from coming back. Runs on the in-memory stores and on D1.
 */
export function describeRemovalFlows(name: string, makeFixture: () => RemovalFlowFixture): void {
    describe(name, () => {
        let fixture: RemovalFlowFixture;
        let harness: AuthHarness;
        let people = 0;

        beforeEach(() => {
            fixture = makeFixture();
            harness = fixture.harness;
            people = 0;
        });

        async function person(email = uniqueEmail()): Promise<Person> {
            people++;
            const browser = harness.browser({ ip: `203.0.113.${String(people)}` });
            await signUp(harness, browser, email);
            const session = (await browser.request('GET', '/api/session')).body as SessionView;
            return { browser, email, userId: session.user.id, orgId: session.activeOrg.id };
        }

        async function owner(): Promise<Person> {
            const someone = await person();
            expect((await someone.browser.request('POST', '/api/billing/checkout', { planId: 'starter' })).status).toBe(
                200,
            );
            return someone;
        }

        async function createTeam(browser: TestBrowser): Promise<TeamView> {
            const response = await browser.request('POST', '/api/teams', { name: 'Client A' });
            expect(response.status).toBe(200);
            return (response.body as { team: TeamView }).team;
        }

        async function register(engine: TestEngine, linkCode: string): Promise<TestResponse> {
            const request = await engine.register(LinkCode.parse(linkCode));
            return harness.browser({ ip: '198.51.100.7' }).request('POST', REGISTER_PATH, request);
        }

        async function linkTo(browser: TestBrowser, teamId: string, engine?: TestEngine): Promise<TestResponse> {
            const issued = await browser.request('POST', `/api/teams/${teamId}/link-codes`);
            expect(issued.status).toBe(200);
            return register(engine ?? (await createTestEngine()), (issued.body as LinkCodeView).linkCode);
        }

        async function linked(browser: TestBrowser, teamId: string): Promise<TestEngine> {
            const engine = await createTestEngine();
            expect((await linkTo(browser, teamId, engine)).status).toBe(200);
            return engine;
        }

        /** Invites a new person to the organization (and teams), and has them accept and switch to it. */
        async function joined(by: Person, teamIds: readonly string[], role = 'member'): Promise<Person> {
            const email = uniqueEmail('invited');
            expect((await by.browser.request('POST', '/api/invites', { emails: [email], role, teamIds })).status).toBe(
                200,
            );
            const message = lastEmail(harness, email);
            if (message.template !== 'team-invite') {
                throw new Error(`expected an invitation, got ${message.template}`);
            }
            const invited = await person(email);
            const token = new URL(message.link).hash.slice(1);
            expect((await invited.browser.request('POST', '/api/invites/accept', { token })).status).toBe(200);
            expect((await invited.browser.request('POST', '/api/session/active-org', { orgId: by.orgId })).status).toBe(
                200,
            );
            return { ...invited, orgId: by.orgId };
        }

        async function stepUp(browser: TestBrowser): Promise<void> {
            const options = requestOptions(await browser.request('POST', '/api/auth/step-up/options'));
            const response = await browser.authenticator.assert(options);
            expect((await browser.request('POST', '/api/auth/step-up/verify', { response })).status).toBe(200);
        }

        function expectProblem(response: TestResponse, status: number, code: string): void {
            expect([response.status, problemCode(response)]).toEqual([status, code]);
        }

        /** An engine-facing problem: C-03's strict schema, `reason` included. */
        function expectEngineProblem(response: TestResponse, status: number, code: string, reason?: string): void {
            expectProblem(response, status, code);
            expect(ProblemDetails.parse(response.body).reason).toBe(reason);
        }

        function unlink(
            engineId: EngineId,
            request: Pick<SignedUnlink, 'body' | 'headers'>,
            ip = '198.51.100.20',
        ): Promise<TestResponse> {
            return harness.post(unlinkPath(engineId), request.body, request.headers, { ip });
        }

        function signed(engine: TestEngine, options: Parameters<typeof signedUnlink>[3] = {}) {
            return signedUnlink(engine, harness.deps.config.dashboardOrigin, harness.clock.nowMs(), options);
        }

        async function beat(engine: TestEngine, seq: number): Promise<TestResponse> {
            const heartbeat = await signedHeartbeat(engine, seq, harness.clock.nowMs());
            return harness.post(heartbeatPath(engine.engineId), heartbeat.body, heartbeat.headers);
        }

        async function bell(who: Person): Promise<Bell['notifications']> {
            const response = await who.browser.request('GET', '/api/notifications');
            return (response.body as Bell).notifications.filter((row) => row.kind === 'project-removed');
        }

        function removalEmails(to: string) {
            return harness.outbox
                .sentTo(to)
                .filter(
                    (message) =>
                        message.template === 'notifications' &&
                        message.items.some((item) => item.kind === 'project-removed'),
                );
        }

        function removedEvents() {
            return harness.usage.state.events
                .filter((row) => row.event === 'engine.removed')
                .map((row) => ({
                    userId: row.userId,
                    engineId: row.engineId,
                    props: JSON.parse(row.props) as unknown,
                }));
        }

        /** An organization with a team holding one project, its admins, and people who must not hear of a removal. */
        async function organization() {
            const boss = await owner();
            const team = await createTeam(boss.browser);
            const engine = await linked(boss.browser, team.teamId);
            const admin = await joined(boss, [], 'admin');
            const lead = await joined(boss, [team.teamId]);
            expect(
                (
                    await boss.browser.request('POST', `/api/teams/${team.teamId}/members/${lead.userId}/role`, {
                        role: 'admin',
                    })
                ).status,
            ).toBe(204);
            const member = await joined(boss, [team.teamId]);
            const outsider = await joined(boss, []);
            return { boss, team, engine, admin, lead, member, outsider };
        }

        describe('Remove project in the dashboard', () => {
            it('removes it for good, tells the org’s owners and admins and the team’s admins, and keeps the team', async () => {
                const { boss, team, engine, admin, lead, member, outsider } = await organization();
                await stepUp(boss.browser);
                const response = await boss.browser.request('POST', `/api/engines/${engine.engineId}/remove`);
                expect(response.status).toBe(200);
                expect((response.body as { engine: EngineView }).engine).toMatchObject({
                    status: 'suspended',
                    suspendedBy: 'owner',
                });
                await harness.settle();

                const teams = (await boss.browser.request('GET', '/api/teams')).body as { teams: TeamView[] };
                expect(teams.teams.map((t) => [t.teamId, t.engineIds])).toEqual([[team.teamId, []]]);
                expect(await fixture.orgAudit(boss.orgId)).toContainEqual({
                    actorUserId: boss.userId,
                    actorKind: 'user',
                    action: 'engine.remove',
                    targetId: engine.engineId,
                });
                expect(removedEvents()).toEqual([
                    { userId: boss.userId, engineId: engine.engineId, props: { via: 'removed' } },
                ]);
                for (const told of [boss, admin, lead]) {
                    expect(await bell(told)).toEqual([
                        {
                            kind: 'project-removed',
                            variant: 'removed',
                            id: expect.any(String) as string,
                            count: 1,
                            openedAt: expect.any(Number) as number,
                            updatedAt: expect.any(Number) as number,
                            seen: false,
                            project: expect.objectContaining({
                                engineId: engine.engineId,
                                removedBy: boss.email,
                            }) as object,
                        },
                    ]);
                }
                for (const untold of [member, outsider]) {
                    expect(await bell(untold)).toEqual([]);
                }

                harness.clock.advance(16 * MINUTE_MS);
                await harness.deliverNotifications();
                for (const told of [boss, admin, lead]) {
                    expect(removalEmails(told.email)).toHaveLength(1);
                }
                expect(removalEmails(member.email)).toEqual([]);
                expect(removalEmails(outsider.email)).toEqual([]);

                await stepUp(boss.browser);
                const again = await boss.browser.request('POST', `/api/engines/${engine.engineId}/remove`);
                expect(again.status).toBe(200);
                await harness.settle();
                expect(
                    (await fixture.orgAudit(boss.orgId)).filter((entry) => entry.action === 'engine.remove'),
                ).toHaveLength(1);
                expect(removedEvents()).toHaveLength(1);
            });

            it('is refused to members and team admins', async () => {
                const { engine, lead, member } = await organization();
                for (const who of [lead, member]) {
                    await stepUp(who.browser);
                    expectProblem(
                        await who.browser.request('POST', `/api/engines/${engine.engineId}/remove`),
                        403,
                        'forbidden',
                    );
                }
                expect(await harness.deps.registry.findEngine(engine.engineId)).not.toBeNull();
            });
        });

        describe('ptbk unlink', () => {
            it('removes the project from its server, with the engine as actor, and tells the same people', async () => {
                const { boss, engine, admin, lead, member } = await organization();
                const response = await unlink(engine.engineId, await signed(engine));
                expect(response.status).toBe(200);
                expect(response.body).toEqual({ v: 1, removed: true });
                await harness.settle();

                expect(await fixture.orgAudit(boss.orgId)).toContainEqual({
                    actorUserId: engine.engineId,
                    actorKind: 'engine',
                    action: 'engine.remove',
                    targetId: engine.engineId,
                });
                expect(removedEvents()).toEqual([
                    { userId: null, engineId: engine.engineId, props: { via: 'unlinked' } },
                ]);
                for (const told of [boss, admin, lead]) {
                    expect((await bell(told)).map((row) => [row.variant, row.project?.removedBy])).toEqual([
                        ['unlinked', null],
                    ]);
                }
                expect(await bell(member)).toEqual([]);
                expectEngineProblem(await beat(engine, 1), 403, 'engine-suspended', 'removed');
                expect(await harness.deps.registry.findEngine(engine.engineId)).toBeNull();

                const again = await unlink(engine.engineId, await signed(engine));
                expect(again.status).toBe(200);
                await harness.settle();
                expect(
                    (await fixture.orgAudit(boss.orgId)).filter((entry) => entry.action === 'engine.remove'),
                ).toHaveLength(1);
            });

            it('never lets the removed identity back, in its own organization or another', async () => {
                const { boss, team, engine } = await organization();
                expect((await unlink(engine.engineId, await signed(engine))).status).toBe(200);
                expectEngineProblem(
                    await linkTo(boss.browser, team.teamId, engine),
                    403,
                    'engine-suspended',
                    'removed',
                );
                const stranger = await owner();
                const theirs = await createTeam(stranger.browser);
                expectEngineProblem(
                    await linkTo(stranger.browser, theirs.teamId, engine),
                    403,
                    'engine-suspended',
                    'removed',
                );
                expect(await harness.deps.engines.isTombstoned(engine.engineId)).toBe(true);
                expect(await harness.deps.registry.findEngine(engine.engineId)).toBeNull();
            });

            it('checks the size and the header before it looks the engine up, and the signature before the body', async () => {
                const { engine } = await organization();
                const unknown = await createTestEngine();
                const oversized = utf8Encode('x'.repeat(UNLINK_REQUEST_MAX_BYTES + 1));
                expect((await unlink(engine.engineId, { body: oversized, headers: {} })).status).toBe(413);
                const garbage = utf8Encode('{not json');
                const forged = await signed(unknown);
                expectEngineProblem(
                    await unlink(engine.engineId, { body: garbage, headers: {} }),
                    401,
                    'bad-signature',
                );
                expectEngineProblem(
                    await unlink(engine.engineId, { body: garbage, headers: forged.headers }),
                    401,
                    'bad-signature',
                );
                expectEngineProblem(
                    await unlink(unknown.engineId, { body: garbage, headers: { [UNLINK_SIGNATURE_HEADER]: 'nope' } }),
                    401,
                    'bad-signature',
                );
                expectEngineProblem(await unlink(unknown.engineId, forged), 404, 'not-found');
                expect(await harness.deps.registry.findEngine(engine.engineId)).not.toBeNull();
            });

            it('refuses another engine’s key, another origin, a body for another engine and a stale timestamp', async () => {
                const { engine } = await organization();
                const other = await createTestEngine();
                expectEngineProblem(
                    await unlink(engine.engineId, await signed(engine, { signer: other.signer })),
                    401,
                    'bad-signature',
                );
                const staging = await signedUnlink(engine, 'https://staging.ptbk.test', harness.clock.nowMs());
                expectEngineProblem(await unlink(engine.engineId, staging), 401, 'bad-signature');
                expectEngineProblem(
                    await unlink(engine.engineId, await signed(engine, { engineId: other.engineId })),
                    400,
                    'invalid-body',
                );
                for (const skew of [-121_000, 121_000]) {
                    const stale = await signedUnlink(
                        engine,
                        harness.deps.config.dashboardOrigin,
                        harness.clock.nowMs() + skew,
                    );
                    const response = await unlink(engine.engineId, stale);
                    expectEngineProblem(response, 401, 'stale-timestamp');
                    expect(ProblemDetails.parse(response.body).serverTime).toBe(
                        new Date(harness.clock.nowMs()).toISOString(),
                    );
                }
                expect(await harness.deps.registry.findEngine(engine.engineId)).not.toBeNull();
            });

            it('refuses a replayed nonce for 5 minutes, then takes it again', async () => {
                const { engine } = await organization();
                const request = await signed(engine);
                expect((await unlink(engine.engineId, request)).status).toBe(200);
                expectEngineProblem(await unlink(engine.engineId, request), 409, 'replayed-nonce');
                harness.clock.advance(UNLINK_NONCE_LIFETIME_MS);
                const later = await signed(engine, { nonce: request.nonce });
                expect((await unlink(engine.engineId, later)).status).toBe(200);
            });

            it('turns a platform suspension into a removal', async () => {
                const { engine } = await organization();
                const suspended = await harness.deps.platformEngines.suspend(engine.engineId, {
                    id: newAdminAuditEntryId(cryptoRandom),
                    adminUserId: newUserId(cryptoRandom),
                    action: 'admin.engine.suspend',
                    targetType: 'engine',
                    targetId: engine.engineId,
                    reason: 'Report #1',
                    createdAt: harness.clock.nowMs(),
                });
                expect(suspended).toBe('suspended');
                expectEngineProblem(await beat(engine, 1), 403, 'engine-suspended', 'suspended');
                expect((await unlink(engine.engineId, await signed(engine))).status).toBe(200);
                expectEngineProblem(await beat(engine, 2), 403, 'engine-suspended', 'removed');
                expect(await harness.deps.platformEngines.find(engine.engineId)).toMatchObject({
                    statusReason: 'removed',
                });
            });

            it('counts the per-engine limit only for signed requests, so unsigned ones cannot block one', async () => {
                const { engine } = await organization();
                const unsigned = { body: utf8Encode('{}'), headers: {} };
                for (let attempt = 0; attempt < 25; attempt++) {
                    const address = `192.0.2.${String(attempt)}`;
                    expect((await unlink(engine.engineId, unsigned, address)).status).toBe(401);
                }
                expect((await unlink(engine.engineId, await signed(engine), '192.0.2.100')).status).toBe(200);
                for (let attempt = 1; attempt < 10; attempt++) {
                    const address = `198.51.100.${String(attempt)}`;
                    expect((await unlink(engine.engineId, await signed(engine), address)).status).toBe(200);
                }
                expectProblem(
                    await unlink(engine.engineId, await signed(engine), '198.51.100.50'),
                    429,
                    'rate-limited',
                );
            });

            it('is limited per address before anything is read', async () => {
                const unsigned = { body: utf8Encode('{}'), headers: {} };
                for (let attempt = 0; attempt < 30; attempt++) {
                    const someone = (await createTestEngine()).engineId;
                    expect((await unlink(someone, unsigned, '192.0.2.200')).status).toBe(401);
                }
                const fresh = (await createTestEngine()).engineId;
                expectProblem(await unlink(fresh, unsigned, '192.0.2.200'), 429, 'rate-limited');
                expect((await unlink(fresh, unsigned, '192.0.2.201')).status).toBe(401);
            });
        });
    });
}
