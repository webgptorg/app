import type { Page } from '@playwright/test';

import { expect, expectNoBrowserErrors, outboxLink, test, uniqueEmail } from './fixtures.ts';
import { notificationsAnswer, sampleNotifications } from './notification-rows.ts';

/** A fresh account has no notifications yet; the list is answered with a realistic mix, and seen as the server would. */
async function serveNotifications(page: Page, rows: ReturnType<typeof sampleNotifications>): Promise<void> {
    const seen = new Set<string>();
    await page.route('**/api/notifications', (route) =>
        route.fulfill({
            json: notificationsAnswer(rows.map((row) => ({ ...row, seen: row.seen || seen.has(row.id) }))),
        }),
    );
    await page.route('**/api/notifications/seen', async (route) => {
        const body = route.request().postDataJSON() as { ids: string[] };
        for (const id of body.ids) seen.add(id);
        await route.fulfill({ status: 204 });
    });
}

test('read notifications by day and change their settings in the panel, under the production CSP', async ({
    page,
    authenticators,
    browserReport,
    checkScreen,
}) => {
    await authenticators.add();
    const email = uniqueEmail('notifications');
    await serveNotifications(page, sampleNotifications(Date.now()));
    await page.goto('/continue');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await page.goto(await outboxLink(page.request, email, 'signup-link'));
    await page.getByRole('button', { name: 'Create passkey' }).click();
    await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();

    await page.getByRole('button', { name: /^Notifications/ }).click();
    await page.getByRole('link', { name: 'See all notifications' }).click();
    await expect(page.getByRole('heading', { name: 'Notifications', level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Today' })).toBeVisible();
    await expect(page.getByText(/^Ongoing for \d+ h \d+ min$/)).toBeVisible();
    await checkScreen('/notifications');

    await page.getByRole('radiogroup', { name: 'Show' }).getByText('Unread').click();
    await expect(page).toHaveURL(/show=unread/);
    await checkScreen('/notifications unread');

    await page.getByRole('button', { name: 'Settings' }).click();
    const panel = page.getByRole('dialog', { name: 'Notification settings' });
    await expect(panel.getByRole('radiogroup', { name: 'Update waiting' })).toBeVisible();
    await expect(page).toHaveURL(/settings=1/);
    await checkScreen('/notifications settings panel');
    await panel.getByRole('radiogroup', { name: 'Update waiting' }).getByText('Off').click();
    await expect(page.getByText('"Update waiting" saved.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page).not.toHaveURL(/settings=1/);

    // Emails sent before the panel existed link to Account settings' old anchor.
    await page.goto('/account#notifications');
    await expect(page.getByRole('dialog', { name: 'Notification settings' })).toBeVisible();
    await expect(page).toHaveURL(/\/notifications\?settings=1$/);

    expectNoBrowserErrors(browserReport());
});

test('a calm empty page under the production CSP', async ({ page, authenticators, browserReport, checkScreen }) => {
    await authenticators.add();
    const email = uniqueEmail('notifications-empty');
    await page.goto('/continue');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.goto(await outboxLink(page.request, email, 'signup-link'));
    await page.getByRole('button', { name: 'Create passkey' }).click();
    await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
    await page.goto('/notifications');
    await expect(page.getByText('Nothing needs you right now.')).toBeVisible();
    await checkScreen('/notifications empty');
    expectNoBrowserErrors(browserReport());
});
