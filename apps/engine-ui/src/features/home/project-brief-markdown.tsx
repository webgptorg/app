import { KNOWN_CAPABILITIES, MAX_PAGE_LIMIT } from '@ptbk/engine-api';
import type { AgentId, ChatId, ReadChat, TaskId } from '@ptbk/engine-api';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Fragment, useMemo } from 'react';

import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';
import { agentListQueryOptions } from '../agents/agents-queries';
import { createReferenceIndex, parseReferences } from '../chat/references/parse-references';
import { MessageMarkdown } from '../chat/render/lazy-markdown';
import { EntityChip } from '../entities/entity-chip';
import { taskListQueryOptions } from '../tasks/tasks-queries';
import { AGENT_LOOK_PARAMS } from './agent-look-params';

type BookLink =
    | { readonly kind: 'agent'; readonly id: AgentId }
    | { readonly kind: 'task'; readonly id: TaskId }
    | { readonly kind: 'chat'; readonly id: ChatId };

/**
 * Book references in the brief can link only to records the member may already list. A missing or ambiguous name
 * is left as written. Markdown links, code and HTML bypass this text-node renderer.
 */
export function ProjectBriefMarkdown({
    text,
    chats,
}: {
    readonly text: string;
    readonly chats: readonly ReadChat[] | undefined;
}) {
    const engineApi = useEngineApi();
    const canReadAgents = useAllows({ permission: 'agents.read' });
    const canReadTasks = useAllows({ capability: KNOWN_CAPABILITIES.tasks, permission: 'tasks.read' });
    const agents = useQuery({
        ...agentListQueryOptions(engineApi, AGENT_LOOK_PARAMS),
        enabled: canReadAgents && (text.includes('@') || text.includes('{')),
    });
    const tasks = useInfiniteQuery({
        ...taskListQueryOptions(engineApi, { limit: MAX_PAGE_LIMIT }),
        enabled: canReadTasks && text.includes('{'),
    });
    const agentItems = canReadAgents ? agents.data?.items : undefined;
    const taskPages = canReadTasks ? tasks.data?.pages : undefined;

    const renderText = useMemo(() => {
        const byName = new Map<string, BookLink | null>();
        const add = (name: string, link: BookLink) => {
            if (name.trim() === '') return;
            const prior = byName.get(name);
            if (prior === undefined) byName.set(name, link);
            else if (prior === null || prior.id !== link.id || prior.kind !== link.kind) byName.set(name, null);
        };
        for (const page of taskPages ?? []) {
            for (const task of page.items) add(task.name, { kind: 'task', id: task.id });
        }
        for (const chat of chats ?? []) {
            const link = { kind: 'chat', id: chat.id } as const;
            add(chat.id, link);
            add(chat.title, link);
        }
        for (const agent of agentItems ?? []) add(agent.name, { kind: 'agent', id: agent.id });
        const agentsById = new Map<string, AgentId>(agentItems?.map(({ id }) => [id, id]));
        const index = createReferenceIndex(agentItems?.map(({ id, name }) => ({ key: id, name })) ?? [], byName.keys());
        return (value: string) =>
            parseReferences(value, index).map((segment, position) => {
                switch (segment.kind) {
                    case 'text':
                        return <Fragment key={position}>{segment.text}</Fragment>;
                    case 'agent': {
                        const id = agentsById.get(segment.key);
                        return id === undefined ? (
                            segment.text
                        ) : (
                            <EntityChip key={position} kind="agent" id={id} name={segment.name} wrap />
                        );
                    }
                    case 'task': {
                        const link = byName.get(segment.name);
                        return link == null ? (
                            `{${segment.name}}`
                        ) : (
                            <EntityChip key={position} {...link} name={segment.name} wrap />
                        );
                    }
                    case 'asks-user':
                        return '+@User';
                }
            });
    }, [agentItems, chats, taskPages]);

    return <MessageMarkdown source={text} renderText={renderText} />;
}
