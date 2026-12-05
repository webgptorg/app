import type { FeedbackTexts } from '@ptbk/ui';

import { m } from '../../../paraglide/messages';

/** The reporter's words in the current language; read at render, so a language switch applies at once. */
export function feedbackTexts(): FeedbackTexts {
    return {
        message: m.feedback_message(),
        addScreenshot: m.feedback_add_screenshot(),
        retakeScreenshot: m.feedback_retake_screenshot(),
        removeScreenshot: m.feedback_remove_screenshot(),
        screenshot: m.feedback_screenshot(),
        screenshotHelp: m.feedback_screenshot_help(),
        tool: m.feedback_tool(),
        redact: m.feedback_redact(),
        highlight: m.feedback_highlight(),
        undo: m.feedback_undo(),
        clear: m.feedback_clear(),
        captureDeclined: m.feedback_capture_declined(),
        captureFailed: m.feedback_capture_failed(),
        sendFailed: m.feedback_send_failed(),
    };
}
