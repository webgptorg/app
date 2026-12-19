import { LIVE_CLIPBOARD_CHANNEL_VERSION } from '@ptbk/engine-api';
import { Spinner, useToast } from '@ptbk/ui';
import { EyeOff, MonitorX } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

import { useBrowser } from '../../app/browser-context';
import { cx } from '../../app/cx';
import { m } from '../../paraglide/messages';
import { blockedLabel, endReasonLabel } from './browser-labels';
import { createCanvasDrawer } from './canvas-drawer';
import {
    clipboardShortcut,
    createClickCounter,
    fittedTabBox,
    heldButton,
    liveKey,
    pressedButton,
    toTabPoint,
    wheelDelta,
} from './live-input';
import type { TabViewport } from './live-input';
import type { LiveSession, LiveView } from './live-session';
import { desktopLiveBrowserBridge } from './live-channel';

/** Until the engine reports the tab's viewport: the fake and most laptops are 16:10. */
const DEFAULT_VIEWPORT: TabViewport = { width: 1280, height: 800 };

export interface LiveScreenProps {
    readonly session: LiveSession;
    readonly view: LiveView;
    readonly label: string;
    readonly hintId: string;
    /** Under the end message, e.g. "Watch again". */
    readonly endAction?: ReactNode;
}

function canvasSize(canvas: HTMLCanvasElement) {
    const box = canvas.getBoundingClientRect();
    return { width: box.width, height: box.height };
}

/** Frames stream to this page only while it shows the tab: the canvas attaches on mount and on a visible page. */
function useAttachedCanvas(session: LiveSession, canvas: RefObject<HTMLCanvasElement | null>) {
    const { frameDrawer } = useBrowser();
    useEffect(() => {
        const element = canvas.current;
        if (element === null) return;
        const detach = session.attach((frameDrawer ?? createCanvasDrawer)(element), canvasSize(element));
        const resize =
            typeof ResizeObserver === 'undefined'
                ? null
                : new ResizeObserver(() => {
                      session.resize(canvasSize(element));
                  });
        resize?.observe(element);
        const visibility = () => {
            session.setPageVisible(document.visibilityState !== 'hidden');
        };
        document.addEventListener('visibilitychange', visibility);
        return () => {
            detach();
            resize?.disconnect();
            document.removeEventListener('visibilitychange', visibility);
        };
    }, [session, canvas, frameDrawer]);
}

/**
 * While the member controls the tab: pointer, wheel, the closed key set and explicit text clipboard transfers.
 * Other Ctrl, Cmd and Alt shortcuts and files stay local. Moves are coalesced to one per animation frame. Keys pass
 * straight to the channel; nothing of what is typed is kept here.
 */
function useForwardedInput(
    session: LiveSession,
    canvas: RefObject<HTMLCanvasElement | null>,
    { width, height }: TabViewport,
    active: boolean,
) {
    const browser = useBrowser();
    const toast = useToast();
    useEffect(() => {
        const element = canvas.current;
        if (!active || element === null) return;
        const viewport = { width, height };
        const point = (event: { clientX: number; clientY: number }, clampOutside = false) => {
            const box = fittedTabBox(element.getBoundingClientRect(), viewport);
            const inside =
                event.clientX >= box.left &&
                event.clientX <= box.left + box.width &&
                event.clientY >= box.top &&
                event.clientY <= box.top + box.height;
            return inside || clampOutside ? toTabPoint(event.clientX, event.clientY, box, viewport) : null;
        };
        const clicks = createClickCounter(() => performance.now());
        let pressCount = 1;
        let move: { x: number; y: number; button: ReturnType<typeof heldButton>; buttons: number } | null = null;
        let frame: number | null = null;
        const flushMove = () => {
            frame = null;
            if (move !== null) session.input({ kind: 'pointer', action: 'move', clicks: 0, ...move }, false);
            move = null;
        };
        const press = (action: 'down' | 'up') => (event: PointerEvent) => {
            const button = pressedButton(event.button);
            const at = point(event, action === 'up');
            if (button === null || at === null) return;
            event.preventDefault();
            if (frame !== null) {
                cancelAnimationFrame(frame);
                flushMove();
            }
            if (action === 'down') {
                element.focus();
                try {
                    element.setPointerCapture(event.pointerId);
                } catch {
                    // The pointer is no longer active (or the browser has no capture); the press still counts.
                }
                pressCount = clicks(event.clientX, event.clientY, button);
            }
            session.input(
                { kind: 'pointer', action, button, buttons: event.buttons & 7, clicks: pressCount, ...at },
                true,
            );
        };
        const down = press('down');
        const up = press('up');
        const moved = (event: PointerEvent) => {
            const at = point(event, (event.buttons & 7) !== 0);
            if (at === null) return;
            move = { ...at, button: heldButton(event.buttons), buttons: event.buttons & 7 };
            frame ??= requestAnimationFrame(flushMove);
        };
        const wheel = (event: WheelEvent) => {
            const at = point(event);
            if (at === null) return;
            event.preventDefault();
            session.input(
                {
                    kind: 'wheel',
                    ...at,
                    deltaX: wheelDelta(event.deltaX, event.deltaMode),
                    deltaY: wheelDelta(event.deltaY, event.deltaMode),
                },
                false,
            );
        };
        let transfer: AbortController | null = null;
        const desktop = desktopLiveBrowserBridge(browser);
        const focusChanged = () => desktop?.setClipboardFocus?.(document.activeElement === element);
        const cancelTransfer = () => {
            transfer?.abort();
            transfer = null;
        };
        const blurred = () => {
            cancelTransfer();
            desktop?.setClipboardFocus?.(false);
        };
        const clipboard = async (action: 'copy' | 'paste') => {
            if (session.getView().version !== LIVE_CLIPBOARD_CHANNEL_VERSION) {
                toast.show({ tone: 'warning', title: m.browser_clipboard_unsupported() });
                return;
            }
            cancelTransfer();
            const controller = new AbortController();
            transfer = controller;
            const signal = controller.signal;
            const readText = () =>
                desktop?.readClipboard !== undefined ? desktop.readClipboard() : navigator.clipboard.readText();
            const report = (title: string) => {
                if (!signal.aborted) toast.show({ tone: 'warning', title });
            };
            const result = session.clipboard(action, readText, signal);
            const copiedText = async () => {
                const reply = await result;
                if (signal.aborted || document.activeElement !== element) throw new Error('cancelled');
                if (reply.status === 'too-large') {
                    report(m.browser_clipboard_too_large());
                    throw new Error('too-large');
                }
                if (reply.status !== 'ok') {
                    report(m.browser_clipboard_failed());
                    throw new Error('unavailable');
                }
                if (action === 'copy' && !reply.text) {
                    report(m.browser_clipboard_empty());
                    throw new Error('empty');
                }
                return reply.text ?? '';
            };
            const feedback = { reported: false };
            const checked = async () => {
                try {
                    return await copiedText();
                } catch (error) {
                    feedback.reported = true;
                    throw error;
                }
            };
            try {
                if (action === 'paste') {
                    const reply = await result;
                    if (reply.status !== 'ok')
                        report(
                            reply.status === 'too-large'
                                ? m.browser_clipboard_too_large()
                                : m.browser_clipboard_failed(),
                        );
                } else if (desktop?.writeClipboard !== undefined) {
                    await desktop.writeClipboard(await checked());
                } else if (typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard.write === 'function') {
                    // Safari requires starting the write in the original activation; resolve data after the remote reply.
                    const data = checked().then((text) => new Blob([text], { type: 'text/plain' }));
                    void data.catch(() => undefined);
                    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })]);
                } else {
                    await navigator.clipboard.writeText(await checked());
                }
            } catch (error) {
                if (!feedback.reported)
                    report(
                        error instanceof Error && error.message.includes('clipboard-too-large')
                            ? m.browser_clipboard_too_large()
                            : action === 'paste'
                              ? m.browser_clipboard_read_denied()
                              : m.browser_clipboard_write_denied(),
                    );
            } finally {
                controller.abort();
                if (transfer === controller) transfer = null;
            }
        };
        const key = (action: 'down' | 'up') => (event: KeyboardEvent) => {
            // The way out for keyboard users: everything else, Tab included, goes to the site.
            if (action === 'down' && event.key === 'Escape' && event.shiftKey) {
                element.blur();
                return;
            }
            const shortcut = clipboardShortcut(event);
            if (shortcut !== null) {
                event.preventDefault();
                if (action === 'down' && !event.repeat && document.activeElement === element) void clipboard(shortcut);
                return;
            }
            const live = liveKey(event);
            if (live === null) return;
            event.preventDefault();
            session.input({ kind: 'key', action, ...live }, true);
        };
        const keyDown = key('down');
        const keyUp = key('up');
        const noMenu = (event: Event) => {
            event.preventDefault();
        };
        element.addEventListener('pointerdown', down);
        element.addEventListener('pointerup', up);
        element.addEventListener('pointermove', moved);
        // Not passive: the page must not scroll while the wheel scrolls the tab.
        element.addEventListener('wheel', wheel, { passive: false });
        focusChanged();
        element.addEventListener('focus', focusChanged);
        element.addEventListener('blur', blurred);
        element.addEventListener('keydown', keyDown);
        element.addEventListener('keyup', keyUp);
        element.addEventListener('contextmenu', noMenu);
        return () => {
            blurred();
            element.removeEventListener('focus', focusChanged);
            element.removeEventListener('blur', blurred);
            if (frame !== null) cancelAnimationFrame(frame);
            element.removeEventListener('pointerdown', down);
            element.removeEventListener('pointerup', up);
            element.removeEventListener('pointermove', moved);
            element.removeEventListener('wheel', wheel);
            element.removeEventListener('keydown', keyDown);
            element.removeEventListener('keyup', keyUp);
            element.removeEventListener('contextmenu', noMenu);
        };
    }, [session, canvas, width, height, active, browser, toast]);
}

function Overlay({ icon, children }: { readonly icon: ReactNode; readonly children: ReactNode }) {
    return (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-text-muted">
            <span className="flex [&>svg]:size-6">{icon}</span>
            {children}
        </div>
    );
}

/** The controlled surface fills the window. Until the matching resize frame arrives it fits rather than distorts. */
export function LiveScreen({ session, view, label, hintId, endAction }: LiveScreenProps) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const viewport = view.frameViewport ?? view.viewport ?? DEFAULT_VIEWPORT;
    const controlling =
        view.mode === 'controlling' && view.blocked === null && view.connection === 'open' && view.endReason === null;
    useAttachedCanvas(session, canvas);
    useForwardedInput(session, canvas, viewport, controlling);

    let overlay: ReactNode = null;
    if (view.endReason !== null) {
        overlay = (
            <Overlay icon={<MonitorX aria-hidden />}>
                <p className="max-w-sm text-text">{endReasonLabel(view.endReason)}</p>
                {endAction}
            </Overlay>
        );
    } else if (view.blocked !== null) {
        overlay = (
            <Overlay icon={<EyeOff aria-hidden />}>
                <p className="max-w-sm [overflow-wrap:anywhere] text-text">{blockedLabel(view.blocked)}</p>
            </Overlay>
        );
    } else if (!view.hasFrame) {
        overlay = (
            <Overlay icon={<Spinner />}>
                <p>{m.browser_connecting_body()}</p>
            </Overlay>
        );
    }

    return (
        <div className="relative min-h-0 flex-1 overflow-hidden bg-sunken">
            <canvas
                ref={canvas}
                width={DEFAULT_VIEWPORT.width}
                height={DEFAULT_VIEWPORT.height}
                role={controlling ? 'application' : 'img'}
                aria-label={label}
                aria-describedby={hintId}
                tabIndex={controlling ? 0 : -1}
                className={cx(
                    'block size-full object-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                    controlling && 'cursor-default touch-none',
                    overlay !== null && 'invisible',
                )}
            />
            {overlay}
        </div>
    );
}
