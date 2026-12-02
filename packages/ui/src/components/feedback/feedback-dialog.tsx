import { Camera, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { useUiMessages } from '../../i18n/ui-provider';
import { Banner } from '../banner/banner';
import { Button } from '../button/button';
import { Dialog } from '../dialog/dialog';
import { Field } from '../field/field';
import { Textarea } from '../textarea/textarea';
import { canCaptureTab, captureTab } from './capture';
import type { CaptureOutcome } from './capture';
import { FEEDBACK_MESSAGE_MAX } from './handoff';
import { flatten } from './raster';
import type { Mark, RasterImage } from './raster';
import { ScreenshotEditor } from './screenshot-editor';
import type { ScreenshotEditorTexts } from './screenshot-editor';

/** A screenshot and the marks drawn on it, kept apart until sending so undo can take a mark back. */
export interface FeedbackScreenshot {
    readonly image: RasterImage;
    readonly marks: readonly Mark[];
}

/** What a report holds when the person sends it: their words, and the screenshot exactly as they saw it, if any. */
export interface FeedbackReport {
    readonly message: string;
    readonly screenshot: RasterImage | null;
}

export type CaptureProblem = Exclude<CaptureOutcome['kind'], 'captured'>;

/**
 * Every word of the reporter. A prop rather than `UiMessages`: the reporter is loaded on demand, and its words come
 * with it instead of weighing on every app's entry bundle.
 */
export interface FeedbackTexts extends ScreenshotEditorTexts {
    /** The message field's label. */
    readonly message: string;
    readonly addScreenshot: string;
    readonly retakeScreenshot: string;
    readonly removeScreenshot: string;
    readonly captureDeclined: string;
    readonly captureFailed: string;
    readonly sendFailed: string;
}

export interface FeedbackFieldsProps {
    readonly message: string;
    readonly onMessageChange: (message: string) => void;
    readonly screenshot: FeedbackScreenshot | null;
    readonly onScreenshotChange: (screenshot: FeedbackScreenshot | null) => void;
    /** Offers "Add screenshot"; without it there is no capture, e.g. where the screenshot came from elsewhere. */
    readonly onAddScreenshot?: (() => void) | undefined;
    readonly captureProblem?: CaptureProblem | null | undefined;
    readonly texts: FeedbackTexts;
}

/** The message and the screenshot with its editor, without a frame: in a dialog, or on a page that received a report. */
export function FeedbackFields({
    message,
    onMessageChange,
    screenshot,
    onScreenshotChange,
    onAddScreenshot,
    captureProblem,
    texts,
}: FeedbackFieldsProps) {
    const problemText = { declined: texts.captureDeclined, failed: texts.captureFailed };
    return (
        <div className="flex flex-col gap-4">
            <Field label={texts.message} required>
                {(control) => (
                    <Textarea
                        {...control}
                        rows={4}
                        maxLength={FEEDBACK_MESSAGE_MAX}
                        value={message}
                        onChange={(event) => {
                            onMessageChange(event.target.value);
                        }}
                    />
                )}
            </Field>
            {screenshot === null ? null : (
                <ScreenshotEditor
                    image={screenshot.image}
                    marks={screenshot.marks}
                    onMarksChange={(marks) => {
                        onScreenshotChange({ ...screenshot, marks });
                    }}
                    texts={texts}
                />
            )}
            {captureProblem === null || captureProblem === undefined ? null : (
                <Banner tone="info">{problemText[captureProblem]}</Banner>
            )}
            <div className="flex flex-wrap gap-2">
                {onAddScreenshot === undefined ? null : (
                    <Button variant="secondary" size="sm" onClick={onAddScreenshot}>
                        <Camera aria-hidden="true" className="size-4" />
                        {screenshot === null ? texts.addScreenshot : texts.retakeScreenshot}
                    </Button>
                )}
                {screenshot === null ? null : (
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                            onScreenshotChange(null);
                        }}
                    >
                        <Trash2 aria-hidden="true" className="size-4" />
                        {texts.removeScreenshot}
                    </Button>
                )}
            </div>
        </div>
    );
}

/** The report as it goes out: the marks burned into the screenshot's pixels. */
export function feedbackReport(message: string, screenshot: FeedbackScreenshot | null): FeedbackReport {
    return {
        message: message.trim(),
        screenshot: screenshot === null ? null : flatten(screenshot.image, screenshot.marks),
    };
}

export interface FeedbackDialogProps {
    readonly open: boolean;
    readonly onClose: () => void;
    readonly title: string;
    /** Where the report goes, in a sentence; shown under the title. */
    readonly description: string;
    readonly sendLabel: string;
    readonly texts: FeedbackTexts;
    /**
     * Called on the person's click only. Resolving closes the dialog and forgets the report; rejecting keeps it open
     * with a note, so nothing typed is lost.
     */
    readonly onSend: (report: FeedbackReport) => Promise<void>;
    /** Injected in tests; the browser's otherwise. */
    readonly mediaDevices?: MediaDevices | undefined;
    readonly children?: ReactNode;
}

/**
 * The reporter: a message, an optional screenshot of this tab with the editor, and Send. The dialog steps aside while
 * the browser captures, so it is not in the picture, and comes back with the screenshot to review.
 */
export function FeedbackDialog({
    open,
    onClose,
    title,
    description,
    sendLabel,
    texts,
    onSend,
    mediaDevices = globalThis.navigator.mediaDevices,
    children,
}: FeedbackDialogProps) {
    const messages = useUiMessages();
    const [message, setMessage] = useState('');
    const [screenshot, setScreenshot] = useState<FeedbackScreenshot | null>(null);
    const [captureProblem, setCaptureProblem] = useState<CaptureProblem | null>(null);
    const [capturing, setCapturing] = useState(false);
    const [sending, setSending] = useState(false);
    const [sendFailed, setSendFailed] = useState(false);

    const reset = () => {
        setMessage('');
        setScreenshot(null);
        setCaptureProblem(null);
        setSendFailed(false);
    };
    const close = () => {
        reset();
        onClose();
    };
    // Without getDisplayMedia (phones, older Safari) there is no button, and the report goes without a screenshot.
    const addScreenshot = (devices: MediaDevices) => () => {
        setCapturing(true);
        setCaptureProblem(null);
        // Called within the click, which getDisplayMedia needs; the dialog closes on the next render, before the prompt.
        void captureTab(devices).then((outcome) => {
            setCapturing(false);
            if (outcome.kind === 'captured') {
                setScreenshot({ image: outcome.image, marks: [] });
            } else {
                setCaptureProblem(outcome.kind);
            }
        });
    };
    const send = () => {
        setSending(true);
        setSendFailed(false);
        onSend(feedbackReport(message, screenshot)).then(
            () => {
                setSending(false);
                close();
            },
            () => {
                setSending(false);
                setSendFailed(true);
            },
        );
    };

    return (
        <Dialog
            open={open && !capturing}
            onClose={close}
            title={title}
            description={description}
            size="lg"
            footer={
                <>
                    <Button variant="secondary" onClick={close}>
                        {messages.cancel()}
                    </Button>
                    <Button loading={sending} disabled={message.trim() === ''} onClick={send}>
                        {sendLabel}
                    </Button>
                </>
            }
        >
            <FeedbackFields
                message={message}
                onMessageChange={setMessage}
                screenshot={screenshot}
                onScreenshotChange={setScreenshot}
                onAddScreenshot={canCaptureTab(mediaDevices) ? addScreenshot(mediaDevices) : undefined}
                captureProblem={captureProblem}
                texts={texts}
            />
            {children}
            {sendFailed ? <Banner tone="danger">{texts.sendFailed}</Banner> : null}
        </Dialog>
    );
}
