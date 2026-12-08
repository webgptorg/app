import {
    Banner,
    Button,
    decodeHandoffFragment,
    decodeJpeg,
    EmptyState,
    encodeJpeg,
    FeedbackFields,
    feedbackReport,
    useToast,
} from '@ptbk/ui';
import type { FeedbackHandoff, FeedbackScreenshot } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { Inbox } from 'lucide-react';
import { useEffect, useState } from 'react';

import { m } from '../../../paraglide/messages';
import type { SessionView } from '../../../shared/api/routes';
import { engineQuery, sessionQuery } from '../../api/queries';
import { useApiClient } from '../../api/api-client-context';
import { useEngineTeam } from '../engines/use-engine-name';
import { useSession } from '../session/use-session';
import { AppFrame } from '../shell/app-shell';
import { Page } from '../shell/page';
import { browserEnvironment, clientcarePayload, sendToClientcare } from './clientcare';
import { configuredFeedbackEndpoint } from './feedback-gate';
import { feedbackTexts } from './feedback-texts';

/** The signed-in frame around the receiver; like the `_app` shell, it renders nothing once the session is gone. */
export function FeedbackRoutePage(props: { readonly session: SessionView; readonly reportKey: string | undefined }) {
    const { data: session } = useQuery({ ...sessionQuery(useApiClient()), initialData: props.session });
    if (session === null) return null;
    return (
        <AppFrame session={session}>
            <ReceivedReport reportKey={props.reportKey} />
        </AppFrame>
    );
}

function ReceivedReport({ reportKey }: { readonly reportKey: string | undefined }) {
    const { feedbackInbox } = useRouter().options.context;
    const navigate = useNavigate();
    // Read once and parsed strictly here, whether it came from memory or storage; Send or Discard forgets it.
    const [received] = useState(() => {
        const fragment = reportKey === undefined ? null : feedbackInbox.peek(reportKey);
        return fragment === null ? null : decodeHandoffFragment(fragment);
    });
    const endpoint = configuredFeedbackEndpoint();
    const done = () => {
        if (reportKey !== undefined) feedbackInbox.forget(reportKey);
        void navigate({ to: '/' });
    };
    if (endpoint === null || received === null) {
        return (
            <EmptyState
                icon={<Inbox aria-hidden />}
                title={endpoint === null ? m.feedback_unavailable() : m.feedback_nothing_title()}
                description={endpoint === null ? undefined : m.feedback_nothing_body()}
                headingLevel={1}
                action={
                    <Button variant="secondary" onClick={done}>
                        {m.feedback_go_home()}
                    </Button>
                }
            />
        );
    }
    return <ReviewReport report={received} endpoint={endpoint} onDone={done} />;
}

function ReviewReport(props: {
    readonly report: FeedbackHandoff;
    readonly endpoint: string;
    readonly onDone: () => void;
}) {
    const { report } = props;
    const session = useSession();
    const toast = useToast();
    const [message, setMessage] = useState(report.message);
    const [screenshot, setScreenshot] = useState<FeedbackScreenshot | null>(null);
    const [unreadable, setUnreadable] = useState(false);
    const [sending, setSending] = useState(false);
    const [failed, setFailed] = useState(false);
    const engine = useQuery({ ...engineQuery(useApiClient(), report.engineId), retry: false });

    useEffect(() => {
        if (report.screenshot === undefined) return;
        let current = true;
        decodeJpeg(report.screenshot).then(
            (image) => {
                if (current) setScreenshot({ image, marks: [] });
            },
            () => {
                if (current) setUnreadable(true);
            },
        );
        return () => {
            current = false;
        };
    }, [report.screenshot]);

    const send = () => {
        setSending(true);
        setFailed(false);
        const outgoing = feedbackReport(message, screenshot);
        const payload = clientcarePayload({
            message: outgoing.message,
            screenshot: outgoing.screenshot === null ? null : encodeJpeg(outgoing.screenshot, 1, 0.85),
            page: report.page,
            source: { kind: 'project', engineId: report.engineId, inAccount: engine.data !== undefined },
            sender: { email: session.user.email, userId: session.user.id, orgId: session.activeOrg.id },
            environment: browserEnvironment(window, new Date()),
        });
        sendToClientcare(props.endpoint, payload).then(
            () => {
                toast.show({ tone: 'success', title: m.feedback_sent() });
                props.onDone();
            },
            () => {
                setSending(false);
                setFailed(true);
            },
        );
    };

    return (
        <Page title={m.feedback_review_title()} description={m.feedback_review_description()} width="narrow">
            <div className="flex flex-col gap-4">
                {engine.isPending ? null : engine.data === undefined ? (
                    <Banner tone="warning" title={m.feedback_source_unknown_title()}>
                        {m.feedback_source_unknown_body()}
                    </Banner>
                ) : (
                    <KnownSource engineId={report.engineId} hostname={engine.data.hostname} label={engine.data.label} />
                )}
                <p className="text-sm text-text-muted [overflow-wrap:anywhere]">
                    {m.feedback_page({ path: new URL(report.page).pathname })}
                </p>
                <FeedbackFields
                    message={message}
                    onMessageChange={setMessage}
                    screenshot={screenshot}
                    onScreenshotChange={setScreenshot}
                    texts={feedbackTexts()}
                />
                {unreadable ? <Banner tone="info">{m.feedback_screenshot_unreadable()}</Banner> : null}
                {failed ? <Banner tone="danger">{m.feedback_send_failed()}</Banner> : null}
                <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="secondary" onClick={props.onDone}>
                        {m.feedback_discard()}
                    </Button>
                    <Button loading={sending} disabled={message.trim() === ''} onClick={send}>
                        {m.feedback_send()}
                    </Button>
                </div>
            </div>
        </Page>
    );
}

function KnownSource(props: { readonly engineId: string; readonly hostname: string; readonly label: string | null }) {
    const { givenName } = useEngineTeam(props.engineId, props.hostname);
    return (
        <p className="text-sm">{m.feedback_source_known({ project: givenName ?? props.label ?? props.hostname })}</p>
    );
}
