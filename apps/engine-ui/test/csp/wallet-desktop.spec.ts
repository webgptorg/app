import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import type { Page, Request } from '@playwright/test';

import { routeFakeEngineApi } from './fake-engine-api.ts';
import { expect, test } from './fixtures.ts';

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

const pending = { kind: 'request', id: 'walletreq-linear', step: 0 } as const;
const origin = 'https://linear.app';
const desktopPath = /^\/api\/v1\/live-sessions\/[^/]+\/desktop(?:\/|$)/;
const path = (request: Request) => new URL(request.url()).pathname;

async function openPendingSignIn(page: Page): Promise<Request> {
    await page.goto('/wallet');
    const request = page.getByRole('listitem').filter({ hasText: 'Ada needs a login for linear.app' });
    const opening = page.waitForRequest(
        (request) => path(request) === '/api/v1/browser-sessions' && request.method() === 'POST',
    );
    await request.getByRole('button', { name: 'Sign in manually' }).tap();
    const opened = await opening;
    await expect(page).toHaveURL(/\/browser\/[^/]+$/);
    await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
    return opened;
}

test('the owner can take over and return to the same Wallet tab on a small touch screen', async ({ page }) => {
    await routeFakeEngineApi(page, {
        liveBrowser: true,
        capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.walletSignIn, KNOWN_CAPABILITIES.walletDesktop],
        walletDesktop: 'available',
    });
    const handBacks: Request[] = [];
    const desktopRequests: Request[] = [];
    page.on('request', (request) => {
        if (path(request).endsWith('/hand-back')) handBacks.push(request);
        if (desktopPath.test(path(request))) desktopRequests.push(request);
    });
    expect((await openPendingSignIn(page)).postDataJSON()).toEqual({ browser: null, origin, wallet: pending });
    const tabUrl = page.url();

    await page.getByRole('button', { name: 'Control the whole computer' }).tap();
    const confirm = page.getByRole('button', { name: 'Take over the whole computer' });
    await expect(confirm).toBeVisible();
    expect(desktopRequests.filter((request) => request.method() === 'POST')).toHaveLength(0);
    await confirm.tap();

    await expect(page.getByRole('heading', { name: 'You control the whole computer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeHidden();
    await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
        .toBeLessThanOrEqual(0);
    await expect.poll(() => desktopRequests.some((request) => path(request).endsWith('/frame'))).toBe(true);

    const input = page.waitForResponse(
        (response) => desktopPath.test(path(response.request())) && path(response.request()).endsWith('/input'),
    );
    await page.getByRole('application', { name: 'Engine desktop' }).tap();
    const click = await input;
    expect(click.ok()).toBe(true);
    expect(click.request().postDataJSON()).toMatchObject({ input: { op: 'click', button: 'left' } });

    const text = page.getByLabel('Text for the focused desktop field');
    await text.fill('test input');
    const typed = page.waitForResponse(
        (response) => desktopPath.test(path(response.request())) && path(response.request()).endsWith('/input'),
    );
    await page.getByRole('button', { name: 'Send text to desktop' }).tap();
    const entered = await typed;
    expect(entered.ok()).toBe(true);
    expect(entered.request().postDataJSON()).toMatchObject({ input: { op: 'type', text: 'test input' } });
    await expect(text).toHaveValue('');

    await page.getByRole('button', { name: 'Return to browser tab' }).tap();
    await expect(page).toHaveURL(tabUrl);
    const done = page.getByRole('button', { name: 'Done', exact: true });
    await expect(done).toBeVisible();
    expect(desktopRequests.filter((request) => request.method() === 'DELETE')).toHaveLength(1);
    expect(handBacks).toHaveLength(0);
    const handBack = page.waitForResponse((response) => path(response.request()).endsWith('/hand-back'));
    await done.tap();
    expect((await handBack).ok()).toBe(true);
    expect(handBacks).toHaveLength(1);
    expect(await page.evaluate(() => window.__ptbkCspViolations ?? [])).toEqual([]);
});

test('an engine without a graphical desktop still offers the original Wallet tab', async ({ page }) => {
    await routeFakeEngineApi(page, {
        liveBrowser: true,
        capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.walletSignIn, KNOWN_CAPABILITIES.walletDesktop],
        walletDesktop: 'headless',
    });
    await openPendingSignIn(page);
    await expect(page.getByText(/not visible on a graphical desktop/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Control the whole computer' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
});

test('a saved Wallet login also offers takeover without requiring an agent request', async ({ page }) => {
    await routeFakeEngineApi(page, {
        liveBrowser: true,
        capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.walletSignIn, KNOWN_CAPABILITIES.walletDesktop],
        walletDesktop: 'available',
    });
    await page.goto('/wallet');
    const opening = page.waitForRequest(
        (request) => path(request) === '/api/v1/browser-sessions' && request.method() === 'POST',
    );
    await page
        .getByRole('region', { name: 'Saved logins' })
        .getByRole('listitem')
        .filter({ hasText: 'github.com' })
        .getByRole('button', { name: 'Sign in manually' })
        .tap();
    expect((await opening).postDataJSON()).toEqual({
        browser: null,
        origin: 'https://github.com',
        wallet: { kind: 'record', id: 'login-github' },
    });
    await expect(page.getByRole('button', { name: 'Control the whole computer' })).toBeVisible();
});

test('a browser-tab@1-only engine still receives the old unbound sign-in body', async ({ page }) => {
    await routeFakeEngineApi(page, { liveBrowser: true });
    const desktopRequests: Request[] = [];
    page.on('request', (request) => {
        if (desktopPath.test(path(request))) desktopRequests.push(request);
    });
    expect((await openPendingSignIn(page)).postDataJSON()).toEqual({ browser: null, origin });
    await expect(page.getByRole('button', { name: 'Control the whole computer' })).toBeHidden();
    expect(desktopRequests).toHaveLength(0);
});
