import { describe, expect, it, vi } from 'vitest';
import { digitalOceanProvider } from '../../src/adapters/registration/digitalocean';
import { sha256Hex } from '../../src/domain/auth/secrets';
import { linkCodeIdSchema, orgIdSchema, teamIdSchema, userIdSchema } from '../../src/domain/ids';
import { signUp } from '../../src/testing/auth-flows';
import { createAuthHarness } from '../../src/testing/auth-harness';
import { TEST_OFF_PLAN } from '../../src/testing/billing-fixtures';
import { createMemoryAuthStore } from '../../src/testing/memory-auth-store';
import { TEST_ENGINE_INSTALLATION } from '../../src/testing/install-fixtures';
import { createTestEngine, engineRecord } from '../../src/testing/test-engine';
import { linkCodeViewSchema, sessionViewSchema, teamViewSchema, type LinkCodeView } from '../../src/shared/api/routes';
import { DIGITALOCEAN } from '../../src/shared/vps-catalog';

async function fixture(scenario: 'ok' | 'price' | 'rejected' | 'unknown' | 'old' | 'no-grant', maxEngines = 3) {
    const token = crypto.randomUUID(),
        user = crypto.randomUUID(),
        team = crypto.randomUUID();
    const creations: { name: string; user_data: string; region: string; size: string }[] = [];
    const send = vi.fn<typeof fetch>(async (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.endsWith('/token')) {
            if (scenario === 'no-grant') return new Response(null, { status: 401 });
            return Response.json({ access_token: token, info: { uuid: user, team_uuid: team } });
        }
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + token);
        if (url.includes('/sizes?'))
            return Response.json({
                sizes: [
                    { slug: 'unrelated-plan', available: false, price_monthly: null },
                    {
                        slug: DIGITALOCEAN.size,
                        price_monthly: scenario === 'price' ? 48 : 24,
                        price_hourly: 0.03571,
                        regions: ['fra1'],
                        available: true,
                    },
                ],
            });
        if (url.endsWith('/revoke')) return Response.json({});
        expect(url).toBe('https://api.digitalocean.com/v2/droplets');
        if (typeof init?.body !== 'string') throw new Error('Expected JSON');
        const body = JSON.parse(await new Response(init.body).text()) as (typeof creations)[number];
        creations.push(body);
        expect(body.user_data).not.toContain(token);
        expect(body.user_data).not.toContain('--setup-link');
        expect(body.user_data).not.toContain('__LINK__');
        expect(body.user_data).toContain('sha256sum --check');
        if (scenario === 'unknown') throw new TypeError('Disconnected');
        if (scenario === 'rejected') return new Response(null, { status: 422 });
        return Response.json({ droplet: { id: 123 } }, { status: 202 });
    });
    const provider = digitalOceanProvider(send, 'https://app.ptbk.test', () => Promise.resolve('public-client'));
    const store = createMemoryAuthStore();
    const harness = createAuthHarness({
        store,
        billing: 'off',
        offPlan: { ...TEST_OFF_PLAN, quotas: { ...TEST_OFF_PLAN.quotas, 'engines.max': maxEngines } },
        engineInstallation: {
            ...TEST_ENGINE_INSTALLATION,
            ...(scenario === 'old' ? {} : { digitalOceanOwner: true as const }),
        },
        vpsProviders: { digitalocean: provider },
    });
    const browser = harness.browser();
    const { verify } = await signUp(harness, browser);
    const org = orgIdSchema.parse(sessionViewSchema.parse(verify.body).activeOrg.id);
    const view = (await browser.request('POST', '/api/engines/link-codes')).body as LinkCodeView;
    const path = '/api/engines/link-codes/' + view.linkCodeId + '/vps';
    const submit = (from = browser) =>
        from.request('POST', path, {
            code: 'fixture-code',
            verifier: 'a'.repeat(43),
            provider: 'digitalocean',
            monthlyUsd: 24,
        });
    const redeem = async (code: LinkCodeView) =>
        harness.deps.linkCodes.redeemForNewEngine(
            await sha256Hex(code.linkCode),
            engineRecord(await createTestEngine(), org),
            null,
        );
    return { browser, path, submit, creations, view, harness, store, org, send, redeem };
}

describe('DigitalOcean launch', () => {
    it('authorizes without spending, then creates once, even across concurrent confirmations', async () => {
        const f = await fixture('ok');
        expect(f.view.vpsProviders).toEqual([{ provider: 'digitalocean' }]);
        expect((await f.browser.request('POST', f.path + '/authorize', { provider: 'digitalocean' })).body).toEqual({
            clientId: 'public-client',
        });
        expect(f.creations).toHaveLength(0);
        const results = await Promise.all([f.submit(), f.submit()]);
        expect(results.map((r) => r.status)).toEqual([200, 200]);
        expect(f.creations).toHaveLength(1);
        expect(f.creations[0]?.user_data).not.toContain(f.view.linkCode);
        expect((await f.browser.request('GET', f.path)).body).toMatchObject({
            reservation: { provider: 'digitalocean', resourceId: '123', startedAt: f.harness.clock.nowMs() },
        });
    });
    it('offers cloud launch when an organization owner links into a team, without granting it to team admins', async () => {
        const f = await fixture('ok');
        const team = await f.browser.request('POST', '/api/teams', { name: 'Cloud test' });
        expect(team.status).toBe(200);
        const teamId = teamIdSchema.parse(teamViewSchema.parse((team.body as { team: unknown }).team).teamId);
        const teamPath = '/api/teams/' + teamId;
        const issuedByOwner = await f.browser.request('POST', teamPath + '/link-codes');
        expect(issuedByOwner.status).toBe(200);
        const ownerCode = linkCodeViewSchema.parse(issuedByOwner.body);
        expect(ownerCode.vpsProviders).toEqual([{ provider: 'digitalocean' }]);
        const ownerVps = '/api/engines/link-codes/' + ownerCode.linkCodeId + '/vps';
        expect((await f.browser.request('POST', ownerVps + '/authorize', { provider: 'digitalocean' })).status).toBe(
            200,
        );
        const launch = await f.browser.request('POST', ownerVps, {
            code: 'fixture-code',
            verifier: 'a'.repeat(43),
            provider: 'digitalocean',
            monthlyUsd: 24,
        });
        expect(launch.status).toBe(200);
        expect(f.creations).toHaveLength(1);
        expect(
            await f.harness.deps.teams.isTeamLinkCode(f.org, teamId, linkCodeIdSchema.parse(ownerCode.linkCodeId)),
        ).toBe(true);

        const member = f.harness.browser();
        const { verify } = await signUp(f.harness, member);
        const userId = userIdSchema.parse(sessionViewSchema.parse(verify.body).user.id);
        f.store.state.memberships.push({ orgId: f.org, userId, role: 'member', createdAt: f.harness.clock.nowMs() });
        expect((await member.request('POST', '/api/session/active-org', { orgId: f.org })).status).toBe(200);
        expect((await f.browser.request('POST', teamPath + '/members', { userId })).status).toBe(204);
        expect(
            (await f.browser.request('POST', teamPath + '/members/' + userId + '/role', { role: 'admin' })).status,
        ).toBe(204);
        const issuedByAdmin = await member.request('POST', teamPath + '/link-codes');
        expect(issuedByAdmin.status).toBe(200);
        const adminCode = linkCodeViewSchema.parse(issuedByAdmin.body);
        expect(adminCode.vpsProviders).toBeUndefined();
        const adminVps = '/api/engines/link-codes/' + adminCode.linkCodeId + '/vps';
        expect((await member.request('POST', adminVps + '/authorize', { provider: 'digitalocean' })).status).toBe(403);
        expect(f.creations).toHaveLength(1);
    });

    it('retains the reservation when a create response is lost', async () => {
        const f = await fixture('unknown');
        await f.submit();
        await f.submit();
        expect(f.creations).toHaveLength(1);
        expect((await f.browser.request('GET', f.path)).body).toMatchObject({ reservation: { resourceId: null } });
    });
    it.each(['price', 'old'] as const)(
        'does not submit when the price or engine capability is unsuitable (%s)',
        async (scenario) => {
            const f = await fixture(scenario);
            expect((await f.submit()).status).toBe(409);
            expect(f.creations).toHaveLength(0);
            if (scenario === 'old') expect(f.view.vpsProviders).toBeUndefined();
        },
    );
    it('allows a new attempt after a definitive refusal', async () => {
        const f = await fixture('rejected');
        expect((await f.submit()).status).toBe(409);
        expect((await f.browser.request('GET', f.path)).body).toMatchObject({ reservation: null });
    });
    it('asks for a fresh authorization after a failed token exchange, without creating a Droplet', async () => {
        const f = await fixture('no-grant');
        const response = await f.submit();
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ code: 'vps-authorization-expired' });
        expect(f.send).toHaveBeenCalledTimes(1);
        expect(f.creations).toHaveLength(0);
        expect((await f.browser.request('GET', f.path)).body).toMatchObject({ reservation: null });
    });
    it('does not call DigitalOcean when the organization has reached its project limit', async () => {
        const f = await fixture('ok', 1);
        const issue = await f.browser.request('POST', '/api/engines/link-codes');
        expect(issue.status).toBe(200);
        expect(await f.redeem(issue.body as LinkCodeView)).toBe('redeemed');
        const response = await f.submit();
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ code: 'engine-limit' });
        expect(f.send).not.toHaveBeenCalled();
    });
    it('keeps the offer and authorization private to the person who issued the code', async () => {
        const f = await fixture('ok');
        const other = f.harness.browser();
        const { verify } = await signUp(f.harness, other);
        const attempt = async () => {
            expect((await other.request('GET', f.path)).status).toBe(404);
            expect((await other.request('POST', f.path + '/authorize', { provider: 'digitalocean' })).status).toBe(404);
            expect((await f.submit(other)).status).toBe(404);
        };
        await attempt();
        f.store.state.memberships.push({
            orgId: f.org,
            userId: userIdSchema.parse(sessionViewSchema.parse(verify.body).user.id),
            role: 'owner',
            createdAt: f.harness.clock.nowMs(),
        });
        expect((await other.request('POST', '/api/session/active-org', { orgId: f.org })).status).toBe(200);
        await attempt();
        expect(f.send).not.toHaveBeenCalled();
    });
    it.each(['used', 'expired'] as const)(
        'refuses pairing codes that are %s without calling the provider',
        async (state) => {
            const f = await fixture('ok');
            if (state === 'used') {
                expect(await f.redeem(f.view)).toBe('redeemed');
            } else {
                expect(
                    await f.harness.deps.linkCodes.cancel(
                        f.org,
                        linkCodeIdSchema.parse(f.view.linkCodeId),
                        f.harness.clock.nowMs(),
                    ),
                ).toBe('cancelled');
            }
            expect((await f.browser.request('POST', f.path + '/authorize', { provider: 'digitalocean' })).status).toBe(
                409,
            );
            expect((await f.submit()).status).toBe(409);
            expect(f.send).not.toHaveBeenCalled();
        },
    );
});
