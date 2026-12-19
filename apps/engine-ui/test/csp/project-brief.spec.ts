import { routeFakeEngineApi } from './fake-engine-api.ts';
import { expect, expectCleanPage, test } from './fixtures.ts';

test('Home renders a saved brief as Markdown without executing or loading model content', async ({ page, visit }) => {
    await routeFakeEngineApi(page, {
        projectBrief: {
            brief: {
                at: '2026-12-10T17:28:00+01:00',
                text: [
                    '**Ready for review.**',
                    '',
                    '- Check the latest results.',
                    '',
                    '| Work | Status |',
                    '| --- | --- |',
                    '| Review | Open |',
                    '',
                    '![tracking](https://attacker.example/pixel)',
                    '',
                    '<script>alert(1)</script>',
                    '',
                    '[Unsafe link](javascript:alert%281%29)',
                ].join('\n'),
            },
            generating: false,
        },
    });

    const report = await visit('/');

    await expect(page.locator('strong').getByText('Ready for review.')).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Check the latest results.' })).toBeVisible();
    await expect(page.getByRole('table').getByRole('cell', { name: 'Open' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Unsafe link' })).toHaveCount(0);
    await expect(page.locator('img[src*="attacker.example"], script:not([src])')).toHaveCount(0);
    expectCleanPage(report);
});
