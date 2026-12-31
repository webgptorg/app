// Flow 7: Wallet passwords are write-only. Add a login with a random canary password, update it with a second one,
// answer an agent's request and remove the login: neither canary ever comes back in the page, a response, browser
// storage or the console.
import type { Request } from '@playwright/test';

import { expectCanariesAbsent, newCanary } from '../../src/canary.ts';
import { addWalletLogin } from '../../src/ui-app.ts';
import { expect, need, test } from '../../src/ui-fixtures.ts';

test('a Bitwarden export imports only selected new logins without exposing any exported secret', async ({
    page,
    context,
    signIn,
    appUrl,
    responses,
    guard,
}) => {
    const sent: Request[] = [];
    context.on('request', (request) => {
        if (request.method() !== 'GET') sent.push(request);
    });
    const suffix = crypto.randomUUID().slice(0, 8);
    const existingSite = `existing-${suffix}.example`;
    const selectedSite = `imported-${suffix}.example`;
    const canaries = [newCanary(), newCanary(), newCanary(), newCanary(), newCanary()];
    const [original, replacement, selected, unselected, note] = canaries;
    if (
        original === undefined ||
        replacement === undefined ||
        selected === undefined ||
        unselected === undefined ||
        note === undefined
    ) {
        throw new Error('Missing test canary');
    }
    await signIn();
    await page.goto(appUrl('/wallet'));
    await addWalletLogin(page, existingSite, 'ada@example.com', original);
    await page.getByRole('button', { name: 'Import logins' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import logins' });
    const chooseFile = dialog.getByRole('button', { name: 'Choose file' });
    const fileStatus = dialog.getByRole('status').filter({ hasText: 'No file selected' });
    await expect(chooseFile).toBeVisible();
    await expect(fileStatus).toBeVisible();
    // Read both boxes in the same browser frame: the dialog translates during its entrance animation.
    await expect
        .poll(() =>
            chooseFile.evaluate((button) => {
                const status = button.parentElement?.querySelector('[role="status"]');
                if (status === null || status === undefined) throw new Error('Missing file picker status');
                const buttonBox = button.getBoundingClientRect();
                const statusBox = status.getBoundingClientRect();
                return Math.abs(buttonBox.y + buttonBox.height / 2 - (statusBox.y + statusBox.height / 2));
            }),
        )
        .toBeLessThan(1);
    const details = dialog.getByText('Security and import details', { exact: true });
    const plaintextWarning = dialog.getByText(/Use a plaintext export/);
    await expect(plaintextWarning).not.toBeVisible();
    await details.click();
    await expect(plaintextWarning).toBeVisible();
    await details.click();
    const item = (name: string, uri: string, password: string) => ({
        type: 1,
        name,
        login: { username: 'ada@example.com', password, uris: [{ uri }] },
    });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), chooseFile.click()]);
    await chooser.setFiles({
        name: 'test-bitwarden-export.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
            JSON.stringify({
                encrypted: false,
                items: [
                    item('Existing', `https://${existingSite}/login`, replacement),
                    item('Selected', `https://${selectedSite}/login`, selected),
                    item('Unselected', `https://unselected-${suffix}.example`, unselected),
                    { type: 2, name: 'A note', notes: note },
                ],
            }),
        ),
    });
    await expect(dialog.getByText('Export loaded', { exact: true })).toBeVisible();
    await expect(dialog.getByText('2 new logins', { exact: true })).toBeVisible();
    await expect(dialog.getByText('1 skipped', { exact: true })).toBeVisible();
    await expect(dialog.getByLabel('Export file')).toHaveValue('');
    await expect(dialog.getByText('test-bitwarden-export.json', { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('checkbox', { name: 'Existing · ada@example.com' })).not.toBeChecked();
    await dialog.getByRole('checkbox', { name: 'Unselected · ada@example.com' }).uncheck();
    await dialog.getByRole('button', { name: 'Import (1)' }).click();
    await expect(dialog.getByText('Import finished.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(
        page.getByRole('region', { name: 'Saved logins' }).getByText('Selected', { exact: true }),
    ).toBeVisible();
    for (const canary of [original, selected]) {
        expect(sent.filter((request) => request.postData()?.includes(canary) === true)).toHaveLength(1);
    }
    for (const canary of [replacement, unselected, note]) {
        expect(sent.some((request) => request.postData()?.includes(canary) === true)).toBe(false);
    }
    await expectCanariesAbsent(canaries, {
        page,
        responses,
        consoleMessages: guard.consoleMessages,
        seenInResponses: 'Selected',
    });
});

test('a login is added, updated and removed without its password ever coming back', async ({
    page,
    context,
    signIn,
    appUrl,
    responses,
    guard,
}) => {
    test.setTimeout(60_000);
    const sent: Request[] = [];
    context.on('request', (request) => {
        if (request.method() !== 'GET') sent.push(request);
    });
    const site = `e2e-${crypto.randomUUID().slice(0, 8)}.example`;
    const label = `${site} · ca…@example.com`;
    const [first, second] = [newCanary(), newCanary()];
    await signIn();
    await page.goto(appUrl('/wallet'));
    await expect(page.getByRole('heading', { level: 1, name: 'Wallet' })).toBeVisible();

    await addWalletLogin(page, site, 'canary@example.com', first);
    const logins = page.getByRole('region', { name: 'Saved logins' });
    // The row names the site once; the engine's masked label lives on in the menu, the dialog and the toast.
    const row = logins.getByRole('listitem').filter({ hasText: site });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Not checked yet');

    await row.getByRole('button', { name: 'Update' }).click();
    const update = page.getByRole('dialog', { name: `Update login for ${site}` });
    await expect(update.getByRole('textbox', { name: /^Username or email/ })).toHaveValue('canary@example.com');
    const password = update.getByLabel(/^Password/);
    await password.fill(second);
    await expect(password).toHaveAttribute('type', 'password');
    await update.getByRole('button', { name: 'Save login' }).click();
    // The toast of the first save may still be up.
    await expect(page.getByText(`Login for ${site} saved.`).last()).toBeVisible();
    await expect(update).toHaveCount(0);

    await row.getByRole('button', { name: `More for ${label}` }).click();
    await page.getByRole('menuitem', { name: 'Remove login' }).click();
    await page
        .getByRole('dialog', { name: `Remove ${label}?` })
        .getByRole('button', { name: 'Remove login' })
        .click();
    await expect(page.getByText(`${label} removed.`)).toBeVisible();
    await expect(row).toHaveCount(0);

    // Positive control: each password did travel to the engine, once, in the request that set it.
    for (const canary of [first, second]) {
        expect(sent.filter((request) => request.postData()?.includes(canary) === true)).toHaveLength(1);
    }
    await expectCanariesAbsent([first, second], {
        page,
        responses,
        consoleMessages: guard.consoleMessages,
        seenInResponses: label,
    });
});

test('an agent request is marked as seen, keeps waiting, and is rejected', async ({ page, engine, signIn, appUrl }) => {
    const walletRequest = need(engine, 'walletRequest');
    const site = `asked-${crypto.randomUUID().slice(0, 8)}.example`;
    await walletRequest(`https://${site}`);
    await signIn();
    await page.goto(appUrl('/wallet'));
    const requests = page.getByRole('region', { name: 'Agents are waiting' });
    const request = requests.getByRole('listitem').filter({ hasText: `needs a login for ${site}` });
    await expect(request).toBeVisible();
    await request.getByRole('button', { name: `More for the ${site} request` }).click();
    await page.getByRole('menuitem', { name: 'Mark as seen' }).click();
    await expect(request).toContainText('Seen');
    await page.reload();
    await expect(request).toContainText('Seen');

    await request.getByRole('button', { name: `More for the ${site} request` }).click();
    await page.getByRole('menuitem', { name: /^Reject request/ }).click();
    await expect(page.getByText(`Request for ${site} rejected.`)).toBeVisible();
    await expect(request).toHaveCount(0);
});
