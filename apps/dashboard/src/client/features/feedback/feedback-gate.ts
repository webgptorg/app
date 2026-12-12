/** clientcare, Contember's support desk: the one origin besides our own that the dashboard's CSP lets it reach. */
export const CLIENTCARE_ORIGIN = 'https://clientcare.contember.com';
/** clientcare looks a project up by its slug, not its ID: an ID answers 404 "Project not found". */
const PROJECT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The clientcare task URL for a project slug, or null (no feedback) when the build sets none or a malformed one. */
export function feedbackEndpoint(project: string | undefined): string | null {
    if (project === undefined || project.length > 64 || !PROJECT_SLUG.test(project)) {
        return null;
    }
    return `${CLIENTCARE_ORIGIN}/ucho/project/${project}/task`;
}

/** Read when asked, not at import, so tests can set `VITE_UCHO_PROJECT` per case. */
export function configuredFeedbackEndpoint(): string | null {
    return feedbackEndpoint(import.meta.env.VITE_UCHO_PROJECT);
}
