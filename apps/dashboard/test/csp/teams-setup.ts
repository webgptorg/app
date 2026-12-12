import type { Browser, Page } from '@playwright/test';
import {
    buildHeartbeat,
    createWebCryptoSigner,
    deriveEngineId,
    EngineVersion,
    generateEd25519KeyPair,
    HEARTBEAT_SIGNATURE_HEADER,
    heartbeatPath,
    LinkCode,
    REGISTER_PATH,
    signHeartbeat,
    signRegistration,
    Timestamp,
} from '@ptbk/protocol';

import { expect, outboxLink, uniqueEmail, type Authenticators } from './fixtures.ts';

/** A same-origin call from the page itself, so the request carries the session and passes the CSRF guard. */
export async function call(page: Page, method: string, path: string, body?: unknown): Promise<unknown> {
    const result = await page.evaluate(
        async ({ method, path, body }) => {
            const response = await fetch(path, {
                method,
                headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            return {
                status: response.status,
                body: response.status === 204 ? null : ((await response.json()) as unknown),
            };
        },
        { method, path, body },
    );
    expect(result.status, `${method} ${path}`).toBeLessThan(300);
    return result.body;
}

async function signUp(page: Page, email: string): Promise<void> {
    await page.goto('/continue');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await page.goto(await outboxLink(page.request, email, 'signup-link'));
    await page.getByRole('button', { name: 'Create passkey' }).click();
    await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
}

/** Links a project into the team as an engine would, online with its first heartbeat, and names it if `label`. */
async function linkProject(page: Page, teamId: string, label: string | null): Promise<string> {
    const issued = (await call(page, 'POST', `/api/teams/${teamId}/link-codes`, {})) as { linkCode: string };
    const signer = await createWebCryptoSigner(await generateEd25519KeyPair({ extractable: false }));
    const engineId = await deriveEngineId(signer.publicKey());
    const registration = await signRegistration(signer, {
        linkCode: LinkCode.parse(issued.linkCode),
        engineVersion: EngineVersion.parse('1.0.0'),
        mode: 'tunnel',
    });
    expect((await page.request.post(REGISTER_PATH, { data: registration })).status()).toBe(200);
    const heartbeat = buildHeartbeat({
        engineId,
        seq: Date.now(),
        ts: Timestamp.parse(new Date().toISOString()),
        version: EngineVersion.parse('1.0.0'),
        uptimeS: 60,
        diskPct: 40,
        ramPct: 60,
        cpuLoad: 'low',
        update: 'none',
        agents: 3,
        members: 2,
    });
    const beat = await page.request.post(heartbeatPath(engineId), {
        data: Buffer.from(heartbeat),
        headers: {
            'Content-Type': 'application/json',
            [HEARTBEAT_SIGNATURE_HEADER]: await signHeartbeat(signer, heartbeat),
        },
    });
    expect(beat.status()).toBe(204);
    if (label !== null) {
        await call(page, 'POST', `/api/engines/${engineId}/label`, { label });
    }
    return engineId;
}

/** Someone invited into `teamIds` who joins from the emailed link in a browser of their own. */
async function joined(
    owner: Page,
    browser: Browser,
    teamIds: readonly string[],
): Promise<{ readonly page: Page; readonly email: string }> {
    const email = uniqueEmail('teams-v2');
    await call(owner, 'POST', '/api/invites', { emails: [email], role: 'member', teamIds });
    let link: string | undefined;
    await expect
        .poll(async () => {
            const response = await owner.request.get(`/api/__dev/emails?to=${encodeURIComponent(email)}`);
            const { emails } = (await response.json()) as { emails: { template: string; text: string }[] };
            link = emails
                .filter((message) => message.template === 'team-invite')
                .at(-1)
                ?.text.match(/https?:\/\/\S+#[A-Za-z0-9_-]{43}/)?.[0];
            return link;
        })
        .toBeDefined();
    const context = await browser.newContext({ baseURL: new URL(owner.url()).origin });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
            protocol: 'ctap2',
            transport: 'internal',
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
        },
    });
    await page.goto(link ?? '');
    await page.getByRole('button', { name: /^Join/ }).click();
    await expect(page.getByRole('heading', { name: "You're in" })).toBeVisible();
    return { page, email };
}

export interface Department {
    readonly owner: Page;
    /** A team admin of Marketing (ADR 0026), an org member otherwise. */
    readonly lead: Page;
    readonly marketing: string;
    readonly sales: string;
}

/**
 * An organization run by departments: Marketing with two projects, a team admin and a pending invitation; Sales with
 * one project and someone who is in no other team, for Marketing's people picker.
 */
export async function department(page: Page, browser: Browser, authenticators: Authenticators): Promise<Department> {
    await authenticators.add();
    await signUp(page, uniqueEmail('teams-v2-owner'));
    await page.goto('/billing');
    await page.getByRole('button', { name: 'Start your 14-day trial of Standard' }).click();
    await expect(page.getByText(/Thank you, your (trial|subscription)/)).toBeVisible();

    const created = async (name: string) =>
        ((await call(page, 'POST', '/api/teams', { name })) as { team: { teamId: string } }).team.teamId;
    const marketing = await created('Marketing');
    const sales = await created('Sales');
    await linkProject(page, marketing, 'Marketing site');
    await linkProject(page, marketing, 'Campaign assistant');
    await linkProject(page, sales, null);

    const lead = await joined(page, browser, [marketing]);
    await joined(page, browser, [sales]);
    const leadId = ((await call(lead.page, 'GET', '/api/session')) as { readonly user: { readonly id: string } }).user
        .id;
    await call(page, 'POST', `/api/teams/${marketing}/members/${leadId}/role`, { role: 'admin' });
    await call(page, 'POST', '/api/invites', {
        emails: [uniqueEmail('teams-v2-pending')],
        role: 'member',
        teamIds: [marketing],
    });
    return { owner: page, lead: lead.page, marketing, sales };
}
