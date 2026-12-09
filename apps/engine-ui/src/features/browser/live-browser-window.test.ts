import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLiveBrowserWindows, liveBrowserWindowPath } from './live-browser-window';

function nativeWindow() {
    const target = { closed: false, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.fn<Window['open']>().mockReturnValue(target as unknown as Window);
    const scope = {
        open,
        setInterval: window.setInterval.bind(window),
        clearInterval: window.clearInterval.bind(window),
    } as unknown as Window;
    return { target, open, windows: createLiveBrowserWindows(scope) };
}

afterEach(() => {
    vi.useRealTimers();
});

describe('the live browser window', () => {
    it('reserves an empty popup on the click, then navigates it to the same-origin viewer', () => {
        const { target, open, windows } = nativeWindow();
        const popup = windows.open();
        expect(open).toHaveBeenCalledWith(
            'about:blank',
            expect.stringMatching(/^ptbk-live-browser-/),
            expect.stringContaining('popup'),
        );
        if (popup === null) throw new Error('expected a reserved popup');
        popup.show('live/1');
        expect(target.location.replace).toHaveBeenCalledWith('/browser/live%2F1?window=1');
        popup.close();
        expect(target.close).toHaveBeenCalledOnce();
    });

    it('opens a known viewer directly and cancels once on actual close', () => {
        vi.useFakeTimers();
        const { target, open, windows } = nativeWindow();
        const popup = windows.open('live-2');
        expect(open).toHaveBeenCalledWith(liveBrowserWindowPath('live-2'), expect.any(String), expect.any(String));
        if (popup === null) throw new Error('expected a dedicated popup');
        expect(popup.closed).toBe(false);
        const closed = vi.fn();
        popup.onClose(closed);
        vi.advanceTimersByTime(800);
        expect(closed).not.toHaveBeenCalled();
        target.closed = true;
        expect(popup.closed).toBe(true);
        vi.advanceTimersByTime(1_200);
        expect(closed).toHaveBeenCalledOnce();
    });

    it('reports an already closed window and treats denied or prematurely closed popups as blocked', () => {
        vi.useFakeTimers();
        const { target, open, windows } = nativeWindow();
        open.mockReturnValueOnce(null);
        expect(windows.open()).toBeNull();
        const popup = windows.open();
        if (popup === null) throw new Error('expected a reserved popup');
        target.closed = true;
        const closed = vi.fn();
        popup.onClose(closed);
        expect(closed).toHaveBeenCalledOnce();
        vi.advanceTimersByTime(400);
        expect(closed).toHaveBeenCalledOnce();
        expect(windows.open()).toBeNull();
    });
});
