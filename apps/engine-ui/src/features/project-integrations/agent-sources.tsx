import type { AgentId } from '@ptbk/engine-api';
import { Section } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';

import { useEngineApi } from '../../app/engine-api-context';
import { ButtonLink } from '../../app/link';
import { m } from '../../paraglide/messages';
import { agentDetailQueryOptions } from '../agents/agents-queries';
import { OverviewLoading } from '../agents/overview-parts';
import { useProjectIntegrations } from './project-integrations-queries';
import { Discoveries, SourceStatus } from './source-details';

/** Use engine resolution, including inherited references. The Book expresses preferences, not grants. */
export function AgentSources({ agentId }: { readonly agentId: AgentId }) {
    const agent = useQuery(agentDetailQueryOptions(useEngineApi(), agentId)).data;
    const sources = useProjectIntegrations();
    if (sources.isPending) return <OverviewLoading label={m.sources_agent_sources()} rows={1} />;
    const items = sources.data?.items.filter((item) => agent && item.agents.includes(agent.name));
    if (!items?.length) return null;
    return (
        <Section title={m.sources_agent_sources()} count={items.length} description={m.sources_intro()}>
            <ul className="divide-y divide-border">
                {items.map((item) => (
                    <li key={item.name} className="py-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <strong className="[overflow-wrap:anywhere]">{item.name}</strong>
                            <SourceStatus status={item.status} />
                        </div>
                        <Discoveries item={item} />
                    </li>
                ))}
            </ul>
            <ButtonLink to="/settings/project-integrations" size="sm" className="w-fit">
                {m.sources_open()}
            </ButtonLink>
        </Section>
    );
}
