import { LiveSessionId } from '@ptbk/engine-api';
import type { EngineApiResponse, WalletDesktopFrame } from '@ptbk/engine-api';
import { UiProvider } from '@ptbk/ui';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { BrowserProvider } from '../../app/browser-context';
import { EngineApiProvider } from '../../app/engine-api-context';
import { createUiMessages } from '../../app/ui-messages';
import { createFakeLocation } from '../../testing/fake-location';
import { createFakeMatchMedia } from '../../testing/fake-match-media';
import { createTestEngineApi } from '../../testing/test-engine-api';
import { WalletDesktopScreen } from './wallet-desktop-screen';

const SESSION = LiveSessionId.parse('desktop-tab');
const PNG = {
    id: 'frame-1',
    width: 1,
    height: 1,
    mimeType: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0y8AAAAASUVORK5CYII=',
} as const;

function viewer(image: WalletDesktopFrame = PNG) {
    const engineApi = createTestEngineApi();
    const deferred = Promise.withResolvers<EngineApiResponse<WalletDesktopFrame>>();
    const frame = vi
        .spyOn(engineApi.walletDesktop, 'frame')
        .mockResolvedValueOnce({ kind: 'ok', data: image })
        .mockReturnValue(deferred.promise);
    const input = vi
        .spyOn(engineApi.walletDesktop, 'input')
        .mockResolvedValue({ kind: 'ok', data: { accepted: true } });
    const refresh = vi.fn(() => Promise.resolve());
    const draw = vi.fn(() => Promise.resolve());
    const clear = vi.fn();
    render(
        <EngineApiProvider client={engineApi}>
            <BrowserProvider
                browser={{
                    storage: undefined,
                    matchMedia: createFakeMatchMedia().matchMedia,
                    location: createFakeLocation('/wallet'),
                    fetch,
                    timeZone: 'UTC',
                    frameDrawer: () => ({ draw, clear }),
                }}
            >
                <UiProvider messages={createUiMessages()} locale="en">
                    <WalletDesktopScreen sessionId={SESSION} leaseId="lease-1" enabled refresh={refresh} />
                </UiProvider>
            </BrowserProvider>
        </EngineApiProvider>,
    );
    return { deferred, frame, input, refresh, draw, clear };
}

const textBox = () => screen.getByLabelText<HTMLInputElement>('Text for the focused desktop field');
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send text to desktop' }));

describe('the owner’s native desktop screen', () => {
    it('does not drop a secret while the picture refreshes, and sends it only on a fresh explicit click', async () => {
        const { deferred, frame, input } = viewer();
        await screen.findByRole('application', { name: 'Engine desktop' });
        fireEvent.click(screen.getByRole('button', { name: 'Tab' }));
        await waitFor(() => {
            expect(frame).toHaveBeenCalledTimes(2);
        });
        fireEvent.change(textBox(), { target: { value: 'sample-pin' } });
        send();
        expect(input).toHaveBeenCalledTimes(1);
        expect(textBox().value).toBe('sample-pin');
        expect(screen.getByText('The desktop is busy refreshing. Try again when the picture is ready.')).toBeDefined();
        await act(async () => {
            deferred.resolve({ kind: 'ok', data: { ...PNG, id: 'frame-2' } });
            await deferred.promise;
        });
        // Same picture, but an explicitly retried command must now use the refreshed frame ID.
        send();
        expect(input).toHaveBeenCalledTimes(2);
        expect(textBox().value).toBe('');
        expect(input.mock.calls[1]?.[2]).toEqual({ frameId: 'frame-2', input: { op: 'type', text: 'sample-pin' } });
    });

    it('clears unsent text and pixels when the app is hidden', async () => {
        const { clear, input } = viewer();
        await screen.findByRole('application', { name: 'Engine desktop' });
        fireEvent.change(textBox(), { target: { value: 'sample-pin' } });
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        try {
            fireEvent(document, new Event('visibilitychange'));
            expect(textBox().value).toBe('');
            expect(clear).toHaveBeenCalled();
            expect(screen.queryByRole('application', { name: 'Engine desktop' })).toBeNull();
            send();
            expect(input).not.toHaveBeenCalled();
        } finally {
            visibility.mockRestore();
        }
    });

    it('does not draw a frame with inconsistent dimensions or enable any input', async () => {
        const { draw, input, refresh } = viewer({ ...PNG, width: 2 });
        await screen.findByText(/The desktop picture is unavailable/);
        expect(draw).not.toHaveBeenCalled();
        expect(input).not.toHaveBeenCalled();
        expect(refresh).toHaveBeenCalledOnce();
        expect(screen.queryByRole('application', { name: 'Engine desktop' })).toBeNull();
    });
});
