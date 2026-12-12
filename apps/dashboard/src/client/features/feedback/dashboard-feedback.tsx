import { encodeJpeg, FeedbackDialog, pageAddress, useToast } from '@ptbk/ui';

import { m } from '../../../paraglide/messages';
import { useSession } from '../session/use-session';
import { browserEnvironment, clientcarePayload, sendToClientcare } from './clientcare';
import { feedbackTexts } from './feedback-texts';

/** Feedback about the dashboard itself, from the user menu: the dialog, then a POST from this tab to clientcare. */
export function DashboardFeedbackDialog(props: {
    readonly endpoint: string;
    readonly open: boolean;
    readonly onClose: () => void;
}) {
    const session = useSession();
    const toast = useToast();
    return (
        <FeedbackDialog
            open={props.open}
            onClose={props.onClose}
            title={m.feedback_title()}
            description={m.feedback_description()}
            sendLabel={m.feedback_send()}
            texts={feedbackTexts()}
            onSend={async (report) => {
                await sendToClientcare(
                    props.endpoint,
                    clientcarePayload({
                        message: report.message,
                        screenshot: report.screenshot === null ? null : encodeJpeg(report.screenshot, 1, 0.85),
                        page: pageAddress(window.location),
                        source: { kind: 'dashboard' },
                        sender: { email: session.user.email, userId: session.user.id, orgId: session.activeOrg.id },
                        environment: browserEnvironment(window, new Date()),
                    }),
                );
                toast.show({ tone: 'success', title: m.feedback_sent() });
            }}
        />
    );
}
