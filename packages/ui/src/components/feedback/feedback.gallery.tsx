import { useState } from 'react';

import type { GalleryEntry } from '../../gallery-entry';
import { TEST_FEEDBACK_TEXTS } from '../../testing/test-messages';
import { Button } from '../button/button';
import { FeedbackDialog } from './feedback-dialog';
import type { Mark, RasterImage } from './raster';
import { ScreenshotEditor } from './screenshot-editor';

/** A made-up page in pixels: a header bar, a sidebar and a few rows, so marks have something to cover. */
function samplePage(width: number, height: number): RasterImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const header = y < 48;
            const sidebar = x < 160;
            const row = !header && !sidebar && x > 200 && x < width - 40 && (y - 80) % 56 < 28;
            const shade = header ? 52 : sidebar ? 228 : row ? 200 : 246;
            const index = (y * width + x) * 4;
            data[index] = shade;
            data[index + 1] = shade;
            data[index + 2] = header ? 90 : shade;
            data[index + 3] = 255;
        }
    }
    return { width, height, data };
}

function EditorDemo() {
    const [image] = useState(() => samplePage(640, 360));
    const [marks, setMarks] = useState<readonly Mark[]>([
        { tool: 'redact', x: 220, y: 80, width: 200, height: 28 },
        { tool: 'highlight', x: 210, y: 130, width: 360, height: 44 },
    ]);
    return <ScreenshotEditor image={image} marks={marks} onMarksChange={setMarks} texts={TEST_FEEDBACK_TEXTS} />;
}

function DialogDemo() {
    const [open, setOpen] = useState(false);
    const [sent, setSent] = useState<string | null>(null);
    return (
        <div className="flex flex-col items-start gap-2">
            <Button
                onClick={() => {
                    setOpen(true);
                }}
            >
                Send feedback
            </Button>
            {sent === null ? null : <p data-testid="feedback-sent">{sent}</p>}
            <FeedbackDialog
                open={open}
                onClose={() => {
                    setOpen(false);
                }}
                title="Send feedback"
                description="It goes to Promptbook support, with your name, after you send it."
                sendLabel="Send"
                texts={TEST_FEEDBACK_TEXTS}
                onSend={(report) => {
                    const size = report.screenshot === null ? 'none' : String(report.screenshot.width);
                    setSent(`${report.message} / screenshot ${size}`);
                    return Promise.resolve();
                }}
            />
        </div>
    );
}

export const feedbackGallery: GalleryEntry = {
    id: 'feedback',
    title: 'FeedbackDialog',
    render: () => (
        <div className="flex flex-col gap-6">
            <DialogDemo />
            <EditorDemo />
        </div>
    ),
};
