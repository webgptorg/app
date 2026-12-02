import { FeedbackDialog, prepareHandoff, useToast } from '@ptbk/ui';
import type { FeedbackTexts } from '@ptbk/ui';

import { useBrowser } from '../../app/browser-context';
import { m } from '../../paraglide/messages';
import { openInNewTab, reportedPage } from './report-problem';
import type { ReportTarget } from './report-problem';

function feedbackTexts(): FeedbackTexts {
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
        sendFailed: m.feedback_open_failed(),
    };
}

/**
 * The reporter, then a new tab on the dashboard with the report in the URL fragment (ADR 0030). This UI calls no
 * server: the fragment never leaves the browser, and the person reviews and sends the report there, signed in.
 */
export function ReportProblemDialog(props: {
    readonly open: boolean;
    readonly onClose: () => void;
    readonly target: ReportTarget;
}) {
    const { dashboardUrl, engineId, hostname } = props.target;
    const browser = useBrowser();
    const toast = useToast();
    const dashboardHost = new URL(dashboardUrl).host;
    return (
        <FeedbackDialog
            open={props.open}
            onClose={props.onClose}
            title={m.report_problem_title()}
            description={m.report_problem_description({ dashboard: dashboardHost })}
            sendLabel={m.report_problem_continue({ dashboard: dashboardHost })}
            texts={feedbackTexts()}
            onSend={(report) => {
                const prepared = prepareHandoff(dashboardUrl, {
                    message: report.message,
                    screenshot: report.screenshot,
                    page: reportedPage(hostname, browser.location.pathname),
                    engineId,
                    preparedAt: new Date(),
                });
                if (prepared === null) return Promise.reject(new Error('no https dashboard'));
                (browser.openTab ?? openInNewTab)(prepared.url);
                if (prepared.screenshotDropped) {
                    toast.show({ tone: 'warning', title: m.report_problem_screenshot_dropped() });
                }
                return Promise.resolve();
            }}
        />
    );
}
