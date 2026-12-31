import {
    LIVE_NAMED_KEYS,
    MAX_WALLET_DESKTOP_SCROLL,
    MAX_WALLET_DESKTOP_TEXT,
    WalletDesktopInput,
} from '@ptbk/engine-api';
import type { LiveSessionId, WalletDesktopFrame } from '@ptbk/engine-api';
import { Button, Input, Spinner } from '@ptbk/ui';
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, SubmitEvent } from 'react';

import { useBrowser } from '../../app/browser-context';
import { useEngineApi } from '../../app/engine-api-context';
import { m } from '../../paraglide/messages';
import { createCanvasDrawer } from './canvas-drawer';
import { liveKey, pressedButton } from './live-input';

const REFRESH_MS = 850;
const REQUEST_MS = 10_000;
const MAX_FRAME_PIXELS = 65_536_000;
const TOUCH_SCROLL_PX = 12;
const NAMED_KEYS: ReadonlySet<string> = new Set(LIVE_NAMED_KEYS);

type FrameMetadata = Pick<WalletDesktopFrame, 'id' | 'width' | 'height'>;
type DisplayState = 'connecting' | 'ready' | 'unavailable';
type InputNotice = 'wait' | 'frame-changed' | 'invalid' | null;

interface WalletDesktopScreenProps {
    readonly sessionId: LiveSessionId;
    readonly leaseId: string;
    readonly enabled: boolean;
    readonly refresh: () => Promise<void>;
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

/** The engine reports coordinates in the actual PNG's pixel space. Check its header before allocating a bitmap. */
function pngPayload(frame: WalletDesktopFrame): Uint8Array {
    const decoded = atob(frame.data);
    if (decoded.length < 24 || decoded.slice(0, 8) !== '\x89PNG\r\n\x1a\n' || decoded.slice(12, 16) !== 'IHDR') {
        throw new Error('Invalid desktop PNG');
    }
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = decoded.charCodeAt(i);
    const header = new DataView(bytes.buffer);
    if (
        header.getUint32(16) !== frame.width ||
        header.getUint32(20) !== frame.height ||
        frame.width * frame.height > MAX_FRAME_PIXELS
    ) {
        throw new Error('Invalid desktop PNG dimensions');
    }
    return bytes;
}

/** No frame pixels or input are kept in React, HTTP or query caches. One in-flight frame/command, never replayed. */
export function WalletDesktopScreen({ sessionId, leaseId, enabled, refresh }: WalletDesktopScreenProps) {
    const engineApi = useEngineApi();
    const { frameDrawer } = useBrowser();
    const canvas = useRef<HTMLCanvasElement>(null);
    const text = useRef<HTMLInputElement>(null);
    const pointer = useRef<{
        readonly id: number;
        readonly x: number;
        readonly y: number;
        readonly frameId: string;
    } | null>(null);
    const frame = useRef<FrameMetadata | null>(null);
    const send = useRef<(input: WalletDesktopInput) => boolean>(() => false);
    const [state, setState] = useState<DisplayState>('connecting');
    const [notice, setNotice] = useState<InputNotice>(null);
    const canInput = enabled && state === 'ready';

    useEffect(() => {
        const element = canvas.current;
        if (element === null || !enabled) return;
        const drawer = (frameDrawer ?? createCanvasDrawer)(element);
        let controller = new AbortController();
        let cancelled = false;
        let working = false;
        let failed = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const visible = () => !cancelled && document.visibilityState !== 'hidden';
        const signal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_MS)]);
        const unschedule = () => {
            if (timer !== null) clearTimeout(timer);
            timer = null;
        };
        const wipe = () => {
            frame.current = null;
            pointer.current = null;
            if (text.current !== null) text.current.value = '';
            drawer.clear();
        };
        const unavailable = () => {
            wipe();
            setState('unavailable');
            if (!failed) void refresh();
            failed = true;
        };
        const poll = async () => {
            unschedule();
            if (working || !visible()) return;
            working = true;
            const generation = controller;
            try {
                const next = await engineApi.walletDesktop.frame(sessionId, leaseId, signal());
                if (!visible() || generation !== controller) return;
                if (next.kind === 'problem') {
                    unavailable();
                    return;
                }
                const { id, width, height } = next.data;
                await drawer.draw({ kind: 'tab-frame-png', seq: 0, timestamp: 0, payload: pngPayload(next.data) });
                if (!visible() || generation !== controller) {
                    drawer.clear();
                    return;
                }
                frame.current = { id, width, height };
                failed = false;
                setState('ready');
            } catch {
                if (visible() && generation === controller) unavailable();
            } finally {
                working = false;
                if (visible()) timer = setTimeout(() => void poll(), failed ? 3_000 : REFRESH_MS);
            }
        };
        send.current = (input) => {
            const current = frame.current;
            if (!visible()) return false;
            if (current === null || working) {
                setNotice('wait');
                return false;
            }
            const checked = WalletDesktopInput.safeParse(input);
            if (!checked.success) {
                setNotice('invalid');
                return false;
            }
            setNotice(null);
            frame.current = null;

            unschedule();
            working = true;
            const generation = controller;
            void engineApi.walletDesktop
                .input(sessionId, leaseId, { frameId: current.id, input: checked.data }, signal())
                .then((result) => {
                    if (!visible() || generation !== controller || result.kind === 'ok') return;
                    if (result.problem.code === 'browser-busy' || result.problem.code === 'unavailable') {
                        setNotice('frame-changed');
                    } else unavailable();
                })
                .catch(() => {
                    if (visible() && generation === controller) unavailable();
                })
                .finally(() => {
                    working = false;
                    if (visible()) void poll();
                });
            return true;
        };
        const stop = () => {
            controller.abort();
            controller = new AbortController();
            unschedule();
            wipe();
        };
        const visibilityChanged = () => {
            if (!visible()) {
                stop();
                setState('connecting');
                setNotice(null);
            } else void poll();
        };
        document.addEventListener('visibilitychange', visibilityChanged);
        window.addEventListener('pagehide', stop);
        const wheel = (event: WheelEvent) => {
            if (frame.current === null) return;
            event.preventDefault();
            const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1;
            send.current({
                op: 'scroll',
                deltaX: clamp(event.deltaX * factor, -MAX_WALLET_DESKTOP_SCROLL, MAX_WALLET_DESKTOP_SCROLL),
                deltaY: clamp(event.deltaY * factor, -MAX_WALLET_DESKTOP_SCROLL, MAX_WALLET_DESKTOP_SCROLL),
            });
        };
        element.addEventListener('wheel', wheel, { passive: false });
        void poll();
        return () => {
            cancelled = true;
            stop();
            send.current = () => false;
            document.removeEventListener('visibilitychange', visibilityChanged);
            window.removeEventListener('pagehide', stop);
            element.removeEventListener('wheel', wheel);
        };
    }, [enabled, engineApi, frameDrawer, leaseId, refresh, sessionId]);

    const onPress = (event: PointerEvent<HTMLCanvasElement>) => {
        if (!canInput || !event.isPrimary || frame.current === null) return;
        if (event.pointerType === 'mouse') event.currentTarget.focus();
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
            // A browser that lost the pointer can still report a release over the picture.
        }
        pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, frameId: frame.current.id };
    };
    const onRelease = (event: PointerEvent<HTMLCanvasElement>) => {
        const start = pointer.current;
        pointer.current = null;
        const current = frame.current;
        const button = pressedButton(event.button);
        if (!canInput || start?.id !== event.pointerId || current === null || button === null || button === 'none')
            return;
        if (start.frameId !== current.id) {
            setNotice('frame-changed');
            return;
        }
        const deltaX = start.x - event.clientX;
        const deltaY = start.y - event.clientY;
        if (event.pointerType === 'touch' && Math.hypot(deltaX, deltaY) > TOUCH_SCROLL_PX) {
            send.current({
                op: 'scroll',
                deltaX: clamp(deltaX, -MAX_WALLET_DESKTOP_SCROLL, MAX_WALLET_DESKTOP_SCROLL),
                deltaY: clamp(deltaY, -MAX_WALLET_DESKTOP_SCROLL, MAX_WALLET_DESKTOP_SCROLL),
            });
            return;
        }
        const bounds = event.currentTarget.getBoundingClientRect();
        if (bounds.width <= 0 || bounds.height <= 0) return;
        send.current({
            op: 'click',
            x: Math.floor(clamp(((event.clientX - bounds.left) * current.width) / bounds.width, 0, current.width - 1)),
            y: Math.floor(
                clamp(((event.clientY - bounds.top) * current.height) / bounds.height, 0, current.height - 1),
            ),
            button,
            count: 1,
        });
    };
    const onKey = (event: KeyboardEvent<HTMLCanvasElement>) => {
        if (!canInput) return;
        if (event.key === 'Escape' && event.shiftKey) {
            event.currentTarget.blur();
            return;
        }
        const translated = liveKey(event.nativeEvent);
        if (translated === null) return;
        event.preventDefault();
        if (NAMED_KEYS.has(translated.key)) {
            send.current({ op: 'key', keys: translated.shift ? ['Shift', translated.key] : [translated.key] });
        } else {
            send.current({ op: 'type', text: translated.key });
        }
    };
    const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!canInput || text.current === null) return;
        const value = text.current.value;
        if (value !== '' && send.current({ op: 'type', text: value })) text.current.value = '';
    };
    return (
        <div className="flex min-w-0 flex-col gap-3">
            <div className="relative overflow-hidden rounded-surface border border-hairline bg-sunken">
                <canvas
                    ref={canvas}
                    role={canInput ? 'application' : 'img'}
                    aria-label={m.wallet_desktop_screen()}
                    tabIndex={canInput ? 0 : -1}
                    className={canInput ? 'block h-auto w-full touch-none' : 'invisible block aspect-video w-full'}
                    onPointerDown={onPress}
                    onPointerUp={onRelease}
                    onPointerCancel={() => {
                        pointer.current = null;
                    }}
                    onContextMenu={(event) => {
                        if (canInput) event.preventDefault();
                    }}
                    onKeyDown={onKey}
                />
                {canInput ? null : (
                    <div
                        className="absolute inset-0 flex items-center justify-center gap-2 px-4 text-center text-sm text-text-muted"
                        role="status"
                    >
                        {enabled && state === 'connecting' ? <Spinner /> : null}
                        {enabled && state === 'connecting'
                            ? m.browser_connecting_body()
                            : m.wallet_desktop_stream_lost()}
                    </div>
                )}
            </div>
            {notice === null ? null : (
                <p role="status" className="text-sm text-text-muted">
                    {notice === 'frame-changed'
                        ? m.wallet_desktop_frame_changed()
                        : notice === 'wait'
                          ? m.wallet_desktop_input_wait()
                          : m.wallet_desktop_input_invalid()}
                </p>
            )}
            <p className="text-xs text-text-muted">{m.wallet_desktop_hint()}</p>
            <div className="flex flex-wrap gap-2">
                {(['Tab', 'Enter', 'Escape'] as const).map((key) => (
                    <Button
                        key={key}
                        type="button"
                        className="min-h-11"
                        disabled={!canInput}
                        onClick={() => send.current({ op: 'key', keys: [key] })}
                    >
                        {key}
                    </Button>
                ))}
            </div>
            <form
                className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"
                autoComplete="off"
                onSubmit={onSubmit}
            >
                <label className="grid min-w-0 gap-1 text-sm text-text-muted">
                    {m.wallet_desktop_text()}
                    <Input
                        ref={text}
                        type="password"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        maxLength={MAX_WALLET_DESKTOP_TEXT}
                        disabled={!canInput}
                        className="min-h-11"
                    />
                </label>
                <Button type="submit" disabled={!canInput} className="min-h-11">
                    {m.wallet_desktop_send_text()}
                </Button>
            </form>
        </div>
    );
}
