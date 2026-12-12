import type { Page } from '@playwright/test';

import { routeFakeEngineApi } from './fake-engine-api.ts';
import { expect, expectCleanPage, test } from './fixtures.ts';

const DASHBOARD = 'https://app.ptbk.test';

/**
 * Chromium's tab capture needs a person to pick the tab; this stands in for it with a canvas stream, painted blue with
 * a white block, so the capture path (ImageCapture, one frame, tracks stopped) runs for real under the engine's CSP.
 */
async function fakeTabCapture(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const state = { stopped: 0 };
        Object.assign(window, { __captureState: state });
        navigator.mediaDevices.getDisplayMedia = () => {
            const canvas = document.createElement('canvas');
            canvas.width = 1280;
            canvas.height = 720;
            const ctx = canvas.getContext('2d');
            const draw = () => {
                if (ctx === null) return;
                ctx.fillStyle = 'rgb(40, 90, 200)';
                ctx.fillRect(0, 0, 1280, 720);
                ctx.fillStyle = 'rgb(255, 255, 255)';
                ctx.fillRect(100, 100, 400, 200);
            };
            draw();
            const timer = setInterval(draw, 50);
            const stream = canvas.captureStream(20);
            for (const track of stream.getTracks()) {
                const stop = track.stop.bind(track);
                track.stop = () => {
                    state.stopped += 1;
                    clearInterval(timer);
                    stop();
                };
            }
            return Promise.resolve(stream);
        };
    });
}

/** The RGB of a JPEG data URL's pixel at fractions of its size, decoded as the dashboard does it. */
function pixelAt(page: Page, dataUrl: string, at: [number, number]): Promise<number[]> {
    return page.evaluate(
        async ({ url, x, y }) => {
            const binary = atob(url.slice(url.indexOf(',') + 1));
            const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const ctx = canvas.getContext('2d');
            ctx?.drawImage(bitmap, 0, 0);
            const data = ctx?.getImageData(Math.floor(bitmap.width * x), Math.floor(bitmap.height * y), 1, 1).data;
            return [data?.[0] ?? -1, data?.[1] ?? -1, data?.[2] ?? -1];
        },
        { url: dataUrl, x: at[0], y: at[1] },
    );
}

test.describe('report a problem under the engine CSP', () => {
    test('captures this tab, blacks out a part and hands the report to the dashboard without a request', async ({
        page,
        visit,
    }) => {
        await fakeTabCapture(page);
        await routeFakeEngineApi(page, { dashboardUrl: DASHBOARD });
        // The dashboard tab opens in the same context; it is answered here, so nothing leaves the test machine.
        await page.context().route(`${DASHBOARD}/**`, (route) =>
            route.fulfill({
                status: 200,
                contentType: 'text/html',
                body: '<!doctype html><title>dashboard</title>',
            }),
        );
        const report = await visit('/settings');
        expectCleanPage(report);
        const origin = new URL(page.url()).origin;
        const foreign: string[] = [];
        page.on('request', (request) => {
            if (new URL(request.url()).origin !== origin) foreign.push(request.url());
        });
        const consoleErrors: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error') consoleErrors.push(message.text());
        });

        await page.getByRole('button', { name: /Owner/ }).first().click();
        await page.getByRole('menuitem', { name: 'Report a problem' }).click();
        const dialog = page.getByRole('dialog', { name: 'Report a problem' });
        await expect(dialog).toBeVisible();
        await dialog.getByRole('textbox', { name: /What happened/ }).fill('Settings jump when saved');
        await dialog.getByRole('button', { name: 'Add a screenshot of this tab' }).click();
        const canvas = dialog.getByRole('img', { name: 'Screenshot to send' });
        await expect(canvas).toBeVisible();
        expect(
            await page.evaluate(
                () => (window as unknown as { __captureState: { stopped: number } }).__captureState.stopped,
            ),
        ).toBe(1);
        // Black out the white block of the captured frame (100–500 × 100–300 of 1280 × 720).
        const box = await canvas.boundingBox();
        if (box === null) throw new Error('no canvas');
        await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.1);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.45, { steps: 4 });
        await page.mouse.up();
        await expect(dialog.getByRole('button', { name: 'Undo' })).toBeEnabled();

        const [dashboard] = await Promise.all([
            page.context().waitForEvent('page'),
            dialog.getByRole('button', { name: 'Continue on app.ptbk.test' }).click(),
        ]);
        await expect(dialog).toBeHidden();
        const opened = new URL(dashboard.url());
        expect(`${opened.origin}${opened.pathname}`).toBe(`${DASHBOARD}/feedback`);
        expect(await dashboard.evaluate(() => window.opener === null)).toBe(true);
        const json = JSON.parse(Buffer.from(opened.hash.replace(/^#r=/, ''), 'base64url').toString('utf8')) as {
            readonly message: string;
            readonly screenshot?: string;
            readonly page: string;
        };
        expect(json.message).toBe('Settings jump when saved');
        expect(json.page).toBe('https://engine.localhost/settings');
        const screenshot = json.screenshot ?? '';
        expect(screenshot).toMatch(/^data:image\/jpeg;base64,/);
        expect(Math.max(...(await pixelAt(page, screenshot, [0.2, 0.25])))).toBeLessThan(40);
        expect((await pixelAt(page, screenshot, [0.9, 0.9]))[2]).toBeGreaterThan(160);

        // The engine UI made no request of its own: the report went only into the new tab's address.
        expect(foreign).toEqual([]);
        expect(consoleErrors).toEqual([]);
        expect(await page.evaluate(() => window.__ptbkCspViolations ?? [])).toEqual([]);
    });
});
