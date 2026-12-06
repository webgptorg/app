import { AgentId } from '@ptbk/engine-api';
import { EntityChip } from '@ptbk/ui';
import { Link } from '@tanstack/react-router';

import { agentHovercard } from '../../entities/entity-chip';
import { threadAgentHere } from './agent-hovercard';
import { useReferenceAgent, useThreadReferences } from './thread-references';

export interface AgentChipProps {
    /** The agent's participant key (its `AgentId`). */
    readonly agentKey: string;
    /** Shown until the thread knows the agent; the thread's own name for it wins. */
    readonly name: string;
    /** The mention as written (`@Copywritera`); `@` and the agent's name otherwise. */
    readonly label?: string;
    /** `false` inside another card: a quiet chip with no hovercard and no action of its own. */
    readonly interactive?: boolean;
    readonly className?: string;
}

/**
 * `@Name` in the agent's colour, linked to the agent. Its hovercard still shows what the agent does in this thread
 * and offers Mention as a separate action.
 */
export function AgentChip({ agentKey, name, label: written, interactive = true, className }: AgentChipProps) {
    const references = useThreadReferences();
    const agent = useReferenceAgent(agentKey, name);
    const onMention = references?.onMention;
    const mention =
        onMention === undefined
            ? undefined
            : () => {
                  onMention(agent);
              };
    const agentId = AgentId.safeParse(agent.key).data;
    return (
        <EntityChip
            wrap
            tone="agent"
            label={written ?? `@${agent.name}`}
            tint={agent.color}
            {...(interactive && references?.canOpenAgents === true && agentId !== undefined
                ? {
                      render: (props) => <Link {...props} to="/agents/$agentId" params={{ agentId }} />,
                      hovercard: agentHovercard(agentId, agent.name, threadAgentHere(agent, references, mention)),
                  }
                : { interactive: false })}
            className={className}
        />
    );
}
