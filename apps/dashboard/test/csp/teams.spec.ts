import { expect, expectNoBrowserErrors, test } from './fixtures.ts';
import { department } from './teams-setup.ts';

test('teams v2: a department with several projects, seen by an org owner and by its team admin', async ({
    page,
    browser,
    authenticators,
    browserReport,
    checkScreen,
}) => {
    const { lead, marketing } = await department(page, browser, authenticators);

    await page.goto('/engines');
    await expect(page.getByRole('link', { name: 'Marketing', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Marketing site' })).toBeVisible();
    await checkScreen('/engines grouped by team');

    await page.goto(`/teams/${marketing}`);
    await expect(page.getByRole('heading', { name: 'Marketing', level: 1 })).toBeVisible();
    await expect(page.getByText('Team admin', { exact: true }).first()).toBeVisible();
    await expect(
        page.getByRole('region', { name: 'Usage' }).getByText('of 3 in the organization').first(),
    ).toBeVisible();
    await checkScreen('/teams/$teamId as org owner');

    await lead.goto(`/teams/${marketing}`);
    await expect(lead.getByRole('heading', { name: 'Marketing', level: 1 })).toBeVisible();
    await expect(lead.getByRole('button', { name: 'Invite people' })).toHaveCount(0);
    await lead.getByRole('button', { name: 'Add people' }).click();
    const dialog = lead.getByRole('dialog', { name: 'Add people to Marketing' });
    await expect(dialog.getByRole('checkbox')).toHaveCount(1);

    expectNoBrowserErrors(browserReport());
});
