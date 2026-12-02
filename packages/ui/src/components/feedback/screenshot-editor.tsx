import { Eraser, Highlighter, Undo2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';

import { useUiMessages } from '../../i18n/ui-provider';
import { Button } from '../button/button';
import { SegmentedControl } from '../segmented-control/segmented-control';
import { flatten, markBetween } from './raster';
import type { Mark, MarkTool, RasterImage } from './raster';

export interface ScreenshotEditorProps {
    readonly image: RasterImage;
    readonly marks: readonly Mark[];
    readonly onMarksChange: (marks: readonly Mark[]) => void;
}

interface Point {
    readonly x: number;
    readonly y: number;
}

/**
 * A screenshot with highlight and redact tools, drawn only on a `<canvas>` sized by its attributes: no `<img>`, no
 * data or blob URL, no inline style. What the canvas shows is {@link flatten} of the image and its marks, the same
 * pixels that are sent.
 */
export function ScreenshotEditor({ image, marks, onMarksChange }: ScreenshotEditorProps) {
    const messages = useUiMessages();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [tool, setTool] = useState<MarkTool>('redact');
    const [start, setStart] = useState<Point | null>(null);
    const [draft, setDraft] = useState<Mark | null>(null);
    const committed = useMemo(() => flatten(image, marks), [image, marks]);

    useEffect(() => {
        const ctx = canvasRef.current?.getContext('2d');
        if (ctx === null || ctx === undefined) return;
        const shown = draft === null ? committed : flatten(committed, [draft]);
        ctx.putImageData(new ImageData(new Uint8ClampedArray(shown.data), shown.width, shown.height), 0, 0);
    }, [committed, draft]);

    const pointAt = (event: PointerEvent<HTMLCanvasElement>): Point => {
        const box = event.currentTarget.getBoundingClientRect();
        return {
            x: ((event.clientX - box.left) * image.width) / Math.max(1, box.width),
            y: ((event.clientY - box.top) * image.height) / Math.max(1, box.height),
        };
    };

    const finish = (event: PointerEvent<HTMLCanvasElement>) => {
        if (start === null) return;
        const mark = markBetween(tool, start, pointAt(event), image);
        setStart(null);
        setDraft(null);
        if (mark !== null) onMarksChange([...marks, mark]);
    };

    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl<MarkTool>
                    aria-label={messages.feedbackTool()}
                    size="sm"
                    value={tool}
                    onChange={setTool}
                    options={[
                        { value: 'redact', label: messages.feedbackRedact() },
                        { value: 'highlight', label: messages.feedbackHighlight() },
                    ]}
                />
                <span aria-hidden="true" className="text-text-subtle">
                    {tool === 'redact' ? <Eraser className="size-4" /> : <Highlighter className="size-4" />}
                </span>
                <div className="ms-auto flex gap-1">
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled={marks.length === 0}
                        onClick={() => {
                            onMarksChange(marks.slice(0, -1));
                        }}
                    >
                        <Undo2 aria-hidden="true" className="size-4" />
                        {messages.feedbackUndo()}
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled={marks.length === 0}
                        onClick={() => {
                            onMarksChange([]);
                        }}
                    >
                        <X aria-hidden="true" className="size-4" />
                        {messages.feedbackClear()}
                    </Button>
                </div>
            </div>
            <div className="max-h-[55dvh] overflow-auto rounded-control border border-(--feedback-canvas-border) bg-(--feedback-canvas-bg)">
                <canvas
                    ref={canvasRef}
                    width={image.width}
                    height={image.height}
                    role="img"
                    aria-label={messages.feedbackScreenshot()}
                    className="block h-auto w-full cursor-crosshair touch-none"
                    onPointerDown={(event) => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setStart(pointAt(event));
                    }}
                    onPointerMove={(event) => {
                        if (start !== null) setDraft(markBetween(tool, start, pointAt(event), image));
                    }}
                    onPointerUp={finish}
                    onPointerCancel={() => {
                        setStart(null);
                        setDraft(null);
                    }}
                />
            </div>
            <p className="text-xs text-text-muted">{messages.feedbackScreenshotHelp()}</p>
        </div>
    );
}
