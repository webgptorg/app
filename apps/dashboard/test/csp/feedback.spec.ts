import type { Page } from '@playwright/test';

import { expect, expectNoBrowserErrors, outboxLink, test, uniqueEmail } from './fixtures.ts';

const CLIENTCARE = 'https://clientcare.contember.com';
/** Not a registered engine: the receiver must warn that the project isn't in the account. */
const ENGINE_ID = 'k3v6xq2mfz4pd7h5wn2rbtcayu';

interface SentReport {
    readonly message: string;
    readonly screenshot?: string;
    readonly customInputs: Record<string, string>;
    readonly metadata: { readonly console: unknown[]; readonly locationInfo: { readonly url: string } };
}

/**
 * Chromium's tab capture needs a person to pick the tab; this stands in for it with a canvas stream, painted blue with
 * a white block, so the capture path (ImageCapture, one frame, tracks stopped) runs for real.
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

/** Answers clientcare, preflight included, and keeps what the page sent. */
async function fakeClientcare(page: Page): Promise<SentReport[]> {
    const sent: SentReport[] = [];
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
    await page.route(`${CLIENTCARE}/**`, async (route) => {
        if (route.request().method() === 'POST') sent.push(route.request().postDataJSON() as SentReport);
        await route.fulfill({ status: 200, headers: cors, json: {} });
    });
    return sent;
}

/** Drags across the canvas between two points given as fractions of its box. */
async function dragOn(page: Page, from: [number, number], to: [number, number]): Promise<void> {
    const canvas = page.getByRole('img', { name: 'Screenshot to send' });
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    if (box === null) throw new Error('no canvas');
    await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 4 });
    await page.mouse.up();
}

/** The RGB of a JPEG data URL's pixel at fractions of its size, decoded the way the app does it. */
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

/** A JPEG made by the browser: white, with a red block in the top-left quarter. */
function sampleJpeg(page: Page): Promise<string> {
    return page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 800;
        canvas.height = 400;
        const ctx = canvas.getContext('2d');
        if (ctx === null) throw new Error('no canvas');
        ctx.fillStyle = 'rgb(255, 255, 255)';
        ctx.fillRect(0, 0, 800, 400);
        ctx.fillStyle = 'rgb(220, 20, 20)';
        ctx.fillRect(0, 0, 400, 200);
        return canvas.toDataURL('image/jpeg', 0.9);
    });
}

function handoffFragment(report: Record<string, unknown>): string {
    return `#r=${Buffer.from(JSON.stringify(report)).toString('base64url')}`;
}

test('feedback with a tab screenshot from the dashboard, and a report handed over from a project, under the production CSP', async ({
    page,
    authenticators,
    browserReport,
    checkScreen,
}) => {
    await fakeTabCapture(page);
    const sent = await fakeClientcare(page);
    await authenticators.add();
    const email = uniqueEmail('feedback');
    await page.goto('/continue');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.goto(await outboxLink(page.request, email, 'signup-link'));
    await page.getByRole('button', { name: 'Create passkey' }).click();
    await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();

    await page.getByRole('button', { name: `Account menu for ${email}` }).click();
    await page.getByRole('menuitem', { name: 'Send feedback' }).click();
    const dialog = page.getByRole('dialog', { name: 'Send feedback' });
    await dialog.getByRole('textbox', { name: /What happened/ }).fill('The list jumps when it refreshes');
    await dialog.getByRole('button', { name: 'Add a screenshot of this tab' }).click();
    await expect(dialog.getByRole('img', { name: 'Screenshot to send' })).toBeVisible();
    expect(
        await page.evaluate(
            () => (window as unknown as { __captureState: { stopped: number } }).__captureState.stopped,
        ),
    ).toBe(1);
    await expect(dialog.getByRole('textbox', { name: /What happened/ })).toHaveValue(
        'The list jumps when it refreshes',
    );
    // Black out the white block of the captured frame (100–500 × 100–300 of 1280 × 720).
    await dragOn(page, [0.05, 0.1], [0.42, 0.45]);
    await checkScreen('feedback dialog with a screenshot');
    await dialog.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText('Sent. Thank you.')).toBeVisible();
    await expect(dialog).toBeHidden();

    const fromDashboard = sent[0];
    expect(fromDashboard?.customInputs).toMatchObject({ source: 'dashboard', senderEmail: email });
    expect(fromDashboard?.metadata.console).toEqual([]);
    expect(fromDashboard?.screenshot).toMatch(/^data:image\/jpeg;base64,/);
    const dashboardShot = fromDashboard?.screenshot ?? '';
    expect(Math.max(...(await pixelAt(page, dashboardShot, [0.2, 0.25])))).toBeLessThan(40);
    const outside = await pixelAt(page, dashboardShot, [0.8, 0.8]);
    expect(Math.max(...outside.map((channel, index) => Math.abs(channel - ([40, 90, 200][index] ?? 0))))).toBeLessThan(
        20,
    );

    const screenshot = await sampleJpeg(page);
    const projectPage = `https://${ENGINE_ID}.engines.ptbk.test/runs`;
    await page.goto(
        `/feedback${handoffFragment({
            v: 1,
            message: 'Runs never finish',
            screenshot,
            page: projectPage,
            engineId: ENGINE_ID,
            preparedAt: new Date().toISOString(),
        })}`,
    );
    await expect(page.getByRole('heading', { name: 'Review your report', level: 1 })).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
    expect(new URL(page.url()).search).toMatch(/^\?report=[A-Za-z0-9_-]{22}$/);
    await expect(page.getByText("From a project that isn't in your account")).toBeVisible();
    await expect(page.getByText('Page: /runs')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Screenshot to send' })).toBeVisible();
    // Black out the red block.
    // The page came in through a replacing redirect; its route crossfade must end before the canvas takes pointers.
    await page.waitForFunction(() => document.getAnimations().length === 0);
    await dragOn(page, [0.01, 0.01], [0.52, 0.52]);
    await checkScreen('/feedback with a report from a project');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();

    const fromProject = sent[1];
    expect(fromProject?.customInputs).toMatchObject({
        source: 'project',
        engineId: ENGINE_ID,
        engineInAccount: 'no',
        senderEmail: email,
    });
    expect(fromProject?.metadata.locationInfo.url).toBe(projectPage);
    const projectShot = fromProject?.screenshot ?? '';
    expect(Math.max(...(await pixelAt(page, projectShot, [0.25, 0.25])))).toBeLessThan(40);
    expect(Math.min(...(await pixelAt(page, projectShot, [0.75, 0.75])))).toBeGreaterThan(220);

    const report = browserReport();
    expect(report.foreignRequests.every((url) => url.startsWith(`${CLIENTCARE}/ucho/project/`))).toBe(true);
    expectNoBrowserErrors({ ...report, foreignRequests: [] });
});
