/** clientcare, Contember's support desk: the one origin besides our own that the dashboard's CSP lets it reach. */
export const CLIENTCARE_ORIGIN = 'https://clientcare.contember.com';
const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The clientcare task URL for a ucho project ID, or null (no feedback) when the build sets none or a malformed one. */
export function feedbackEndpoint(project: string | undefined): string | null {
    if (project === undefined || !PROJECT_ID.test(project)) {
        return null;
    }
    return `${CLIENTCARE_ORIGIN}/ucho/project/${project}/task`;
}

/** Read when asked, not at import, so tests can set `VITE_UCHO_PROJECT` per case. */
export function configuredFeedbackEndpoint(): string | null {
    return feedbackEndpoint(import.meta.env.VITE_UCHO_PROJECT);
}
