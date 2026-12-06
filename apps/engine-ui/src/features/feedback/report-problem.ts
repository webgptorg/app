/**
 * Where "Report a problem" hands a report over: the dashboard this engine is linked to, only over https, and only for
 * an engine that tells its ID (API 1.1), which the dashboard needs to name the project. Otherwise there is no entry.
 * The desktop app answers its own local shell (`https://projects.localhost/`), which has no `/feedback` to receive one.
 */
export function reportTarget(
    engine:
        | { readonly dashboardUrl: string | null; readonly engineId: string | null; readonly hostname: string }
        | undefined,
): ReportTarget | null {
    if (engine?.dashboardUrl == null || engine.engineId === null) return null;
    if (!URL.canParse(engine.dashboardUrl)) return null;
    const dashboard = new URL(engine.dashboardUrl);
    if (
        dashboard.protocol !== 'https:' ||
        dashboard.hostname === 'localhost' ||
        dashboard.hostname.endsWith('.localhost')
    ) {
        return null;
    }
    return { dashboardUrl: engine.dashboardUrl, engineId: engine.engineId, hostname: engine.hostname };
}

export interface ReportTarget {
    readonly dashboardUrl: string;
    readonly engineId: string;
    /** The hostname the engine serves this UI on, always over https once it is linked to a dashboard. */
    readonly hostname: string;
}

/**
 * The page a report is about: the engine's own https address and the path, never a query or fragment. Built from the
 * location with the engine's hostname, since a linked engine is only ever served over https on it.
 */
export function reportedPage(hostname: string, location: Pick<Location, 'origin' | 'pathname'>): string {
    const url = new URL(location.origin);
    // Set, not resolved: a path like `//other.example/x` stays a path on this host.
    url.pathname = location.pathname;
    url.protocol = 'https:';
    url.hostname = hostname;
    url.port = '';
    return `${url.origin}${url.pathname}`;
}

export function openInNewTab(url: string): void {
    window.open(url, '_blank', 'noopener,noreferrer');
}
