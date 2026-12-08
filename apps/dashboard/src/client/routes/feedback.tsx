import { createFileRoute, redirect } from '@tanstack/react-router';

import { FEEDBACK_KEY } from '../features/feedback/feedback-inbox';
import { FeedbackRoutePage } from '../features/feedback/feedback-page';
import { requireSession } from '../features/session/session-guards';

interface FeedbackSearch {
    /** The one-time key the report waits under; the report itself never goes into the address. */
    readonly report?: string;
}

/**
 * `/feedback#r=…`: a report handed over from a project's UI (ADR 0030). Outside the signed-in layout, so this guard
 * runs first: it moves the fragment into memory and replaces the address before anything renders or redirects to
 * sign-in, and keeps the report in this tab across sign-in.
 */
export const Route = createFileRoute('/feedback')({
    validateSearch: (search: Readonly<Record<string, unknown>>): FeedbackSearch => {
        const report = search['report'];
        return typeof report === 'string' && FEEDBACK_KEY.test(report) ? { report } : {};
    },
    beforeLoad: async ({ context, location, search }) => {
        if (location.hash !== '') {
            const key = context.feedbackInbox.receive(
                location.hash.startsWith('#') ? location.hash : `#${location.hash}`,
            );
            throw redirect({ to: '/feedback', search: { report: key }, replace: true });
        }
        try {
            return await requireSession(context, location);
        } catch (error) {
            if (search.report !== undefined) context.feedbackInbox.persist(search.report);
            throw error;
        }
    },
    component: function Feedback() {
        const { session } = Route.useRouteContext();
        const { report } = Route.useSearch();
        return <FeedbackRoutePage session={session} reportKey={report} />;
    },
});
