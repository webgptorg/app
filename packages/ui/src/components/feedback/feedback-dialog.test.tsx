import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { expectNoAxeViolations } from '../../testing/axe';
import { canvasPixels, installCanvasStub } from '../../testing/canvas';
import { renderUi } from '../../testing/render';
import { TEST_FEEDBACK_TEXTS } from '../../testing/test-messages';
import type * as CaptureModule from './capture';
import type { CaptureOutcome } from './capture';
import { FeedbackDialog, FeedbackFields } from './feedback-dialog';
import type { FeedbackReport, FeedbackScreenshot } from './feedback-dialog';
import type { RasterImage } from './raster';
import { ScreenshotEditor } from './screenshot-editor';

const captureTab = vi.hoisted(() => vi.fn<() => Promise<CaptureOutcome>>());
vi.mock('./capture', async (importOriginal) => ({
    ...(await importOriginal<typeof CaptureModule>()),
    captureTab,
}));

function white(width: number, height: number): RasterImage {
    return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
}

const MEDIA = { getDisplayMedia: vi.fn() } as unknown as MediaDevices;

function canvas(): HTMLCanvasElement {
    const element = screen.getByRole('img', { name: 'Screenshot to send' });
    if (!(element instanceof HTMLCanvasElement)) throw new Error('not a canvas');
    return element;
}

/** Drags across the canvas, whose box matches its pixels one to one. */
function drag(target: HTMLCanvasElement, from: [number, number], to: [number, number]) {
    target.getBoundingClientRect = () => ({ left: 0, top: 0, width: target.width, height: target.height }) as DOMRect;
    fireEvent.pointerDown(target, { pointerId: 1, clientX: from[0], clientY: from[1] });
    fireEvent.pointerMove(target, { pointerId: 1, clientX: to[0], clientY: to[1] });
    fireEvent.pointerUp(target, { pointerId: 1, clientX: to[0], clientY: to[1] });
}

function Harness(props: { onSend: (report: FeedbackReport) => Promise<void>; mediaDevices?: MediaDevices }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type="button"
                onClick={() => {
                    setOpen(true);
                }}
            >
                Feedback
            </button>
            <FeedbackDialog
                open={open}
                onClose={() => {
                    setOpen(false);
                }}
                title="Send feedback"
                description="It goes to support."
                sendLabel="Send"
                texts={TEST_FEEDBACK_TEXTS}
                onSend={props.onSend}
                mediaDevices={props.mediaDevices}
            />
        </>
    );
}

beforeEach(() => {
    installCanvasStub();
    Element.prototype.setPointerCapture = vi.fn();
    captureTab.mockReset();
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('FeedbackDialog', () => {
    it.each(['light', 'dark'] as const)(
        'asks for a message before Send, with no axe violations (%s)',
        async (theme) => {
            const { container, user } = renderUi(<Harness onSend={vi.fn()} mediaDevices={MEDIA} />, { theme });
            await user.click(screen.getByRole('button', { name: 'Feedback' }));
            expect(screen.getByRole('dialog', { name: 'Send feedback' })).toBeDefined();
            expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
            await user.type(screen.getByRole('textbox', { name: /What happened/ }), '   ');
            expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
            await expectNoAxeViolations(container);
        },
    );

    it('steps aside while capturing, then shows the screenshot to edit and sends it as shown', async () => {
        let resolve: (outcome: CaptureOutcome) => void = () => undefined;
        captureTab.mockReturnValue(
            new Promise((done) => {
                resolve = done;
            }),
        );
        const onSend = vi.fn<(report: FeedbackReport) => Promise<void>>(() => Promise.resolve());
        const { user } = renderUi(<Harness onSend={onSend} mediaDevices={MEDIA} />);
        await user.click(screen.getByRole('button', { name: 'Feedback' }));
        await user.type(screen.getByRole('textbox', { name: /What happened/ }), ' The list is empty ');
        await user.click(screen.getByRole('button', { name: 'Add a screenshot of this tab' }));
        expect(captureTab).toHaveBeenCalledWith(MEDIA);
        expect(screen.queryByRole('dialog')).toBeNull();

        await act(async () => {
            resolve({ kind: 'captured', image: white(40, 20) });
            await Promise.resolve();
        });
        expect(screen.getByRole('dialog', { name: 'Send feedback' })).toBeDefined();
        expect(screen.getByRole('textbox', { name: /What happened/ })).toHaveProperty('value', ' The list is empty ');
        drag(canvas(), [2, 2], [12, 12]);

        await user.click(screen.getByRole('button', { name: 'Send' }));
        expect(onSend).toHaveBeenCalledOnce();
        const report = onSend.mock.calls[0]?.[0];
        expect(report?.message).toBe('The list is empty');
        expect([...(report?.screenshot?.data.subarray(0, 4) ?? [])]).toEqual([255, 255, 255, 255]);
        const redacted = (5 * 40 + 5) * 4;
        expect([...(report?.screenshot?.data.subarray(redacted, redacted + 4) ?? [])]).toEqual([0, 0, 0, 255]);
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });

        await user.click(screen.getByRole('button', { name: 'Feedback' }));
        expect(screen.getByRole('textbox', { name: /What happened/ })).toHaveProperty('value', '');
        expect(screen.queryByRole('img', { name: 'Screenshot to send' })).toBeNull();
    });

    it.each([
        ['declined', "No screenshot: sharing this tab wasn't allowed."],
        ['failed', "The screenshot couldn't be taken."],
    ] as const)('says when the capture is %s and goes on without one', async (kind, text) => {
        captureTab.mockResolvedValue({ kind });
        const onSend = vi.fn(() => Promise.resolve());
        const { user } = renderUi(<Harness onSend={onSend} mediaDevices={MEDIA} />);
        await user.click(screen.getByRole('button', { name: 'Feedback' }));
        await user.click(screen.getByRole('button', { name: 'Add a screenshot of this tab' }));
        expect(await screen.findByText(new RegExp(text.replace(/[.?]/g, '\\$&')))).toBeDefined();
        await user.type(screen.getByRole('textbox', { name: /What happened/ }), 'Slow');
        await user.click(screen.getByRole('button', { name: 'Send' }));
        expect(onSend).toHaveBeenCalledWith({ message: 'Slow', screenshot: null });
    });

    it('offers no screenshot where the browser cannot capture a tab', async () => {
        const { user } = renderUi(<Harness onSend={vi.fn()} mediaDevices={{} as MediaDevices} />);
        await user.click(screen.getByRole('button', { name: 'Feedback' }));
        expect(screen.queryByRole('button', { name: /screenshot/ })).toBeNull();
    });

    it('keeps the report and says so when sending fails', async () => {
        const onSend = vi.fn(() => Promise.reject(new Error('offline')));
        const { user } = renderUi(<Harness onSend={onSend} mediaDevices={MEDIA} />);
        await user.click(screen.getByRole('button', { name: 'Feedback' }));
        await user.type(screen.getByRole('textbox', { name: /What happened/ }), 'Broken');
        await user.click(screen.getByRole('button', { name: 'Send' }));
        expect(await screen.findByText('Not sent. Try again in a moment.')).toBeDefined();
        expect(screen.getByRole('textbox', { name: /What happened/ })).toHaveProperty('value', 'Broken');
    });

    it('forgets everything on Cancel', async () => {
        const onSend = vi.fn();
        const { user } = renderUi(<Harness onSend={onSend} mediaDevices={MEDIA} />);
        await user.click(screen.getByRole('button', { name: 'Feedback' }));
        await user.type(screen.getByRole('textbox', { name: /What happened/ }), 'Draft');
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onSend).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Feedback' }));
        expect(screen.getByRole('textbox', { name: /What happened/ })).toHaveProperty('value', '');
    });
});

function FieldsHarness({ initial }: { initial: FeedbackScreenshot | null }) {
    const [message, setMessage] = useState('');
    const [screenshot, setScreenshot] = useState(initial);
    return (
        <FeedbackFields
            message={message}
            onMessageChange={setMessage}
            screenshot={screenshot}
            onScreenshotChange={setScreenshot}
            texts={TEST_FEEDBACK_TEXTS}
        />
    );
}

describe('FeedbackFields', () => {
    it('shows a received screenshot without a capture button, and lets it be removed', async () => {
        const { user } = renderUi(<FieldsHarness initial={{ image: white(10, 10), marks: [] }} />);
        expect(screen.queryByRole('button', { name: /Add a screenshot/ })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Remove the screenshot' }));
        expect(screen.queryByRole('img', { name: 'Screenshot to send' })).toBeNull();
    });
});

function EditorHarness({ image }: { image: RasterImage }) {
    const [marks, setMarks] = useState<FeedbackScreenshot['marks']>([]);
    return <ScreenshotEditor image={image} marks={marks} onMarksChange={setMarks} texts={TEST_FEEDBACK_TEXTS} />;
}

describe('ScreenshotEditor', () => {
    it('draws exactly the flattened pixels: a redaction is black on the canvas itself', () => {
        renderUi(<EditorHarness image={white(30, 30)} />);
        const target = canvas();
        expect([target.width, target.height]).toEqual([30, 30]);
        expect(target.getAttribute('style')).toBeNull();
        drag(target, [0, 0], [10, 10]);
        const shown = canvasPixels(target);
        expect([...(shown?.data.subarray(0, 4) ?? [])]).toEqual([0, 0, 0, 255]);
        expect([...(shown?.data.subarray((20 * 30 + 20) * 4, (20 * 30 + 20) * 4 + 4) ?? [])]).toEqual([
            255, 255, 255, 255,
        ]);
    });

    it('highlights, undoes and clears', async () => {
        const { user } = renderUi(<EditorHarness image={white(30, 30)} />);
        const target = canvas();
        const undo = screen.getByRole('button', { name: 'Undo' });
        const clear = screen.getByRole('button', { name: 'Clear marks' });
        expect(undo.hasAttribute('disabled')).toBe(true);

        await user.click(screen.getByRole('radio', { name: 'Highlight' }));
        drag(target, [5, 5], [25, 25]);
        expect([...(canvasPixels(target)?.data.subarray((5 * 30 + 5) * 4, (5 * 30 + 5) * 4 + 3) ?? [])]).toEqual([
            234, 88, 12,
        ]);
        drag(target, [0, 0], [6, 6]);
        expect(canvasPixels(target)?.data[0]).toBe(234);

        await user.click(undo);
        expect(canvasPixels(target)?.data[0]).toBe(255);
        await user.click(clear);
        expect(canvasPixels(target)?.data[(5 * 30 + 5) * 4]).toBe(255);
        expect(clear.hasAttribute('disabled')).toBe(true);
    });

    it('ignores a click, a cancelled drag and a move without a press', () => {
        renderUi(<EditorHarness image={white(30, 30)} />);
        const target = canvas();
        drag(target, [3, 3], [4, 4]);
        fireEvent.pointerMove(target, { pointerId: 1, clientX: 20, clientY: 20 });
        fireEvent.pointerUp(target, { pointerId: 1, clientX: 20, clientY: 20 });
        target.getBoundingClientRect = () => ({ left: 0, top: 0, width: 30, height: 30 }) as DOMRect;
        fireEvent.pointerDown(target, { pointerId: 1, clientX: 0, clientY: 0 });
        fireEvent.pointerMove(target, { pointerId: 1, clientX: 20, clientY: 20 });
        expect(canvasPixels(target)?.data[0]).toBe(0);
        fireEvent.pointerCancel(target, { pointerId: 1 });
        expect(canvasPixels(target)?.data[0]).toBe(255);
        expect(screen.getByRole('button', { name: 'Undo' }).hasAttribute('disabled')).toBe(true);
    });

    it('draws nothing without a 2D context, and does not fail', () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        renderUi(<EditorHarness image={white(10, 10)} />);
        expect(canvasPixels(canvas())).toBeUndefined();
    });

    it('maps the pointer from a scaled-down canvas box to image pixels', () => {
        renderUi(<EditorHarness image={white(100, 100)} />);
        const target = canvas();
        target.getBoundingClientRect = () => ({ left: 10, top: 10, width: 50, height: 50 }) as DOMRect;
        fireEvent.pointerDown(target, { pointerId: 1, clientX: 35, clientY: 35 });
        fireEvent.pointerUp(target, { pointerId: 1, clientX: 60, clientY: 60 });
        const shown = canvasPixels(target);
        expect(shown?.data[(60 * 100 + 60) * 4]).toBe(0);
        expect(shown?.data[(40 * 100 + 40) * 4]).toBe(255);
    });
});
