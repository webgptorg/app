import { readFile } from 'node:fs/promises';

import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';

import { FAKE_CHAT_ID, routeFakeEngineApi } from './fake-engine-api.ts';
import { expect, test } from './fixtures.ts';

test('pastes an image, drops a binary and downloads the unchanged bytes after reloading the chat', async ({ page }) => {
    await routeFakeEngineApi(page, {
        capabilities: [KNOWN_CAPABILITIES.chatAttachments, KNOWN_CAPABILITIES.notifications],
    });
    await page.goto(`/chats/${FAKE_CHAT_ID}`);
    const composer = page.getByRole('textbox', { name: 'Message' });
    await expect(composer).toBeVisible();

    await composer.evaluate((element) => {
        const clipboardData = new DataTransfer();
        clipboardData.items.add(
            new File([Uint8Array.of(0xff, 0xd8, 0xff, 0xd9)], 'clipboard.jpg', { type: 'image/jpeg' }),
        );
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([Uint8Array.of(0, 0xff, 0x7f)], 'recording.bin'));
        element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    });
    await expect(page.getByText('clipboard.jpg', { exact: true })).toBeVisible();
    await expect(page.getByText('recording.bin', { exact: true })).toBeVisible();

    // A user can send the files without typing a caption. Wait for the saved turn before reloading.
    const [sent] = await Promise.all([
        page.waitForResponse((response) => {
            // Use the saved response, not the optimistic attachment rows.
            return response.request().method() === 'POST' && response.url().endsWith(`/chats/${FAKE_CHAT_ID}/messages`);
        }),
        composer.press('Enter'),
    ]);
    expect(sent.ok()).toBe(true);
    const history = page.getByRole('region', { name: 'Messages' });
    await expect(history.getByRole('link', { name: 'recording.bin' })).toBeVisible();
    await page.reload();
    await expect(history.getByRole('link', { name: 'clipboard.jpg' })).toBeVisible();
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        history.getByRole('link', { name: 'recording.bin' }).click(),
    ]);
    expect(await readFile(await download.path())).toEqual(Buffer.from([0, 0xff, 0x7f]));
    expect(await page.evaluate(() => window.__ptbkCspViolations ?? [])).toEqual([]);
});
