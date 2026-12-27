import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { ReadAiTool } from '@ptbk/engine-api';
import { Button, RelativeTime } from '@ptbk/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';

import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { getLocale } from '../../paraglide/runtime';

/** Quota metadata is fetched only in Settings, never through the inference check or Home. */
export function HarnessUsagePanel({
    tool,
    revision,
}: {
    readonly tool: ReadAiTool;
    readonly revision?: string | undefined;
}) {
    const enabled = useAllows({ capability: KNOWN_CAPABILITIES.aiToolUsage, permission: 'ai-tools.read' });
    const engine = useEngineApi();
    const cache = useQueryClient();
    const key = ['ai-tools', 'usage', tool.id, tool.status, tool.auth?.method, tool.auth?.account, revision] as const;
    const query = useQuery({
        queryKey: key,
        queryFn: async ({ signal }) => unwrap(await engine.aiTools.usage(tool.id, false, signal)),
        enabled: enabled && tool.status !== 'not-configured',
        refetchInterval: 300_000,
        staleTime: 300_000,
        gcTime: 0,
        retry: false,
    });
    const refresh = useMutation({
        mutationFn: async (requested: typeof key) => {
            await cache.cancelQueries({ queryKey: requested, exact: true });
            return unwrap(await engine.aiTools.usage(requested[2], true, AbortSignal.timeout(30_000)));
        },
        onSuccess: (value, requested) => {
            // A sign-in/rename can replace this row while the request is in flight.
            if (cache.getQueryState(requested)) cache.setQueryData(requested, value);
        },
    });
    if (!enabled || tool.status === 'not-configured') return null;
    const usage = query.data;
    const number = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 });
    return (
        <section className="mt-2 flex flex-col gap-2 text-xs" aria-label={m.ai_tools_usage() + ' · ' + tool.id}>
            <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{m.ai_tools_usage()}</span>
                {usage?.plan ? <span className="text-text-muted">{usage.plan}</span> : null}
                <Button
                    size="sm"
                    variant="ghost"
                    loading={refresh.isPending || query.isFetching}
                    onClick={() => {
                        refresh.mutate(key);
                    }}
                >
                    {m.ai_tools_usage_refresh()}
                </Button>
                {usage?.settingsUrl ? (
                    <a
                        className="inline-flex items-center gap-1 underline"
                        href={usage.settingsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        {m.ai_tools_usage_provider()} <ExternalLink className="size-3" aria-hidden />
                    </a>
                ) : null}
            </div>
            {query.isPending ? <p className="text-text-muted">{m.ai_tools_usage_loading()}</p> : null}
            {query.isError || refresh.isError || usage?.status === 'unavailable' || usage?.status === 'unknown' ? (
                <p className="text-text-muted">{m.ai_tools_usage_unavailable()}</p>
            ) : null}
            {usage?.status === 'unsupported' ? (
                <p className="text-text-muted">{m.ai_tools_usage_unsupported()}</p>
            ) : null}
            {usage?.status === 'stale' || (usage && (query.isError || refresh.isError)) ? (
                <p className="text-warning">{m.ai_tools_usage_stale()}</p>
            ) : null}
            {usage?.observedAt ? (
                <p className="text-text-muted">
                    {m.ai_tools_usage_updated()} <RelativeTime value={new Date(usage.observedAt)} />
                </p>
            ) : null}
            {usage?.sharedWith.length ? (
                <p className="text-text-muted">{m.ai_tools_usage_shared({ names: usage.sharedWith.join(', ') })}</p>
            ) : null}
            {usage?.status === 'fresh' && usage.meters.length === 0 ? (
                <p className="text-text-muted">{m.ai_tools_usage_empty()}</p>
            ) : null}
            {usage?.meters.map((meter) => {
                const percent = meter.unlimited ? null : meter.usedPercent;
                const label = meter.scope ? `${meter.label} · ${meter.scope}` : meter.label;
                const value = meter.unlimited
                    ? m.ai_tools_usage_unlimited()
                    : percent === null
                      ? m.ai_tools_usage_unknown()
                      : `${number.format(percent)} %`;
                const amount =
                    meter.used !== null || meter.total !== null
                        ? `${meter.used === null ? '—' : number.format(meter.used)} / ${meter.total === null ? '—' : number.format(meter.total)} ${meter.unit ?? ''}`
                        : null;
                return (
                    <div className="flex flex-col gap-1" key={meter.id}>
                        <span className="flex flex-wrap justify-between gap-2">
                            <span>{label}</span>
                            <span className="tabular-nums">{value}</span>
                        </span>
                        {percent !== null ? (
                            <progress
                                aria-label={label}
                                max={100}
                                value={Math.min(100, percent)}
                                className={`h-2 w-full ${percent >= 90 ? 'accent-danger' : percent >= 75 ? 'accent-warning' : 'accent-success'}`}
                            />
                        ) : null}
                        {amount !== null ? <span className="text-text-muted">{amount}</span> : null}
                        {meter.remaining !== null ? (
                            <span className="text-text-muted">
                                {m.ai_tools_usage_remaining({
                                    amount: number.format(meter.remaining),
                                    unit: meter.unit ?? '',
                                })}
                            </span>
                        ) : null}
                        {meter.resetsAt ? (
                            <span className="text-text-muted">
                                {m.ai_tools_usage_resets()} <RelativeTime value={new Date(meter.resetsAt)} /> ·{' '}
                                {new Intl.DateTimeFormat(getLocale(), {
                                    dateStyle: 'medium',
                                    timeStyle: 'short',
                                }).format(new Date(meter.resetsAt))}
                            </span>
                        ) : null}
                    </div>
                );
            })}
        </section>
    );
}
