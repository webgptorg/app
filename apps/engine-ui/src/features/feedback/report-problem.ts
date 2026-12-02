import type { EngineInfo } from '@ptbk/engine-api';

/**
 * Where "Report a problem" hands a report over: the dashboard this engine is linked to, only over https, and only for
 * an engine that tells its ID (API 1.1), which the dashboard needs to name the project. Otherwise there is no entry.
 */
export function reportTarget(
    engine: Pick<EngineInfo, 'dashboardUrl' | 'engineId'> | undefined,
): { readonly dashboardUrl: string; readonly engineId: string } | null {
    if (engine?.dashboardUrl == null || engine.engineId === null) return null;
    if (!URL.canParse(engine.dashboardUrl) || new URL(engine.dashboardUrl).protocol !== 'https:') return null;
    return { dashboardUrl: engine.dashboardUrl, engineId: engine.engineId };
}

export function openInNewTab(url: string): void {
    window.open(url, '_blank', 'noopener,noreferrer');
}
