import { Eraser, Highlighter, Undo2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';

import { Button } from '../button/button';
import { SegmentedControl } from '../segmented-control/segmented-control';
import { flatten, markBetween } from './raster';
import type { Mark, MarkTool, RasterImage } from './raster';

/** The editor's words, from the app's catalogue; they come in with the dialog, which apps load on demand. */
export interface ScreenshotEditorTexts {
    /** The canvas's accessible name. */
    readonly screenshot: string;
    readonly screenshotHelp: string;
    readonly tool: string;
    readonly redact: string;
    readonly highlight: string;
    readonly undo: string;
    readonly clear: string;
}

export interface ScreenshotEditorProps {
    readonly image: RasterImage;
    readonly marks: readonly Mark[];
    readonly onMarksChange: (marks: readonly Mark[]) => void;
    readonly texts: ScreenshotEditorTexts;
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
export function ScreenshotEditor({ image, marks, onMarksChange, texts }: ScreenshotEditorProps) {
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
                    aria-label={texts.tool}
                    size="sm"
                    value={tool}
                    onChange={setTool}
                    options={[
                        { value: 'redact', label: texts.redact },
                        { value: 'highlight', label: texts.highlight },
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
                        {texts.undo}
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
                        {texts.clear}
                    </Button>
                </div>
            </div>
            <div className="flex justify-center rounded-control border border-(--feedback-canvas-border) bg-(--feedback-canvas-bg)">
                <canvas
                    ref={canvasRef}
                    width={image.width}
                    height={image.height}
                    role="img"
                    aria-label={texts.screenshot}
                    // Scaled down to fit both ways, keeping its ratio; a scrolling box would hide part of what is sent.
                    className="block h-auto max-h-[55dvh] w-auto max-w-full cursor-crosshair touch-none"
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
            <p className="text-xs text-text-muted">{texts.screenshotHelp}</p>
        </div>
    );
}
