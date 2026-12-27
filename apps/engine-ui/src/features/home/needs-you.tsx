import { AgentId, KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { AccessRequest, ReadChat, ReadTask, ReadWalletRequest } from '@ptbk/engine-api';
import { EmptyState, Section, Skeleton, STATUS_TINT_CLASSES } from '@ptbk/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, KeyRound, MessageCircleQuestion, UserRoundPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { cx } from '../../app/cx';
import { useEngineApi } from '../../app/engine-api-context';
import { ButtonLink } from '../../app/link';
import type { Attention, FeatureDefinition } from '../../app/registry/feature';
import { useAllows, useVisibleFeatures } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { taskCopy, taskDisplayName } from '../tasks/task-copy';
import { AgentAvatar } from '../agents/agent-avatar';
import { chatEntriesQueryOptions } from '../chat/chat-queries';
import { tintStyle } from '../chat/references/agent-color';
import { chatName } from '../chat/chat-name';
import { useOpenHelpRequests } from '../browser/browser-queries';
import { HelpRequestsSlot } from '../browser/browser-slots';
import { AgentLink, ENTITY_REQUIREMENTS, EntityChip } from '../entities/entity-chip';
import { useWaitingAccessRequests } from '../members/members-feature';
import { WaitingTaskLinks } from '../tasks/waiting-task-links';
import { useWallet } from '../wallet/wallet-queries';
import { walletRequestHeadline } from '../wallet/wallet-request-copy';
import { questionQuote } from './question-text';
import { useAgentLook } from './use-agent-look';
import { useHomeTasks } from './use-home-tasks';

/** One thing waiting on the member: who or what, in a sentence, and the one action that answers it. */
function NeedsYouItem({
    leading,
    tint,
    tintClassName,
    title,
    children,
    action,
}: {
    readonly leading: ReactNode;
    /** An agent's colour (CSSOM `--tint`), for its questions. */
    readonly tint?: string | undefined;
    /** A state's `--tint` class, for everything else. */
    readonly tintClassName?: string | undefined;
    readonly title: ReactNode;
    readonly children?: ReactNode;
    readonly action: ReactNode;
}) {
    return (
        <li
            className={cx('soft-surface flex items-start gap-3 px-4 py-3', tintClassName)}
            style={tint === undefined ? undefined : tintStyle(tint)}
        >
            <span className="mt-0.5 flex shrink-0 [&>svg]:size-5 [&>svg]:text-tint">{leading}</span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{title}</span>
                {children}
            </span>
            <span className="flex shrink-0 items-center self-center">{action}</span>
        </li>
    );
}

/** The question's own words, from the thread's newest entries (the cache the thread itself reads). */
function QuestionQuote({ chat, messageId }: { readonly chat: ReadChat; readonly messageId: string }) {
    const entries = useInfiniteQuery(chatEntriesQueryOptions(useEngineApi(), chat.id));
    // A line of text tall, as the quote mostly is: a shorter placeholder grew every question item when it arrived.
    if (entries.isPending) return <Skeleton className="h-5 w-2/3" />;
    const message = entries.data?.pages
        .flatMap((page) => page.items)
        .find((entry) => entry.type === 'message' && entry.id === messageId);
    const quote = message?.type === 'message' ? questionQuote(message.content) : '';
    if (quote === '') return null;
    // Agent words: a text node, never markup.
    return <q className="line-clamp-2 text-sm text-text-muted [overflow-wrap:anywhere]">{quote}</q>;
}

function QuestionItem({
    chat,
    question,
    tasks,
}: {
    readonly chat: ReadChat;
    readonly question: ReadChat['questions'][number];
    readonly tasks: readonly ReadTask[];
}) {
    const author = chat.members.find(
        (member) => member.kind === question.author.kind && member.key === question.author.key,
    );
    const name = author?.name ?? question.author.key;
    const look = useAgentLook(question.author.key);
    const canOpenAgents = useAllows(ENTITY_REQUIREMENTS.agent);
    return (
        <NeedsYouItem
            tint={look.color}
            leading={
                <AgentAvatar
                    name={name}
                    agentKey={question.author.key}
                    profile={look.profile}
                    origin={look.origin}
                    size="xs"
                />
            }
            title={
                <>
                    <span>
                        <AgentLink
                            id={AgentId.safeParse(question.author.key).data ?? null}
                            name={name}
                            canOpen={canOpenAgents}
                        >
                            {name}
                        </AgentLink>{' '}
                        {m.home_asks_you_after_name()}
                    </span>
                    <span className="ms-1.5 font-normal text-text-muted">{chatName(chat)}</span>
                </>
            }
            action={
                <ButtonLink
                    to="/chats/$chatId"
                    params={{ chatId: chat.id }}
                    search={{ message: question.messageId }}
                    size="sm"
                >
                    {m.home_reply()}
                </ButtonLink>
            }
        >
            <QuestionQuote chat={chat} messageId={question.messageId} />
            <WaitingTaskLinks tasks={tasks.map((task) => ({ taskId: task.id, name: taskDisplayName(task) }))} />
        </NeedsYouItem>
    );
}

function TaskItem({ task }: { readonly task: ReadTask }) {
    const wait = task.waitingFor;
    return (
        <NeedsYouItem
            tintClassName={STATUS_TINT_CLASSES.warning}
            leading={<MessageCircleQuestion aria-hidden />}
            title={<EntityChip kind="task" id={task.id} name={taskDisplayName(task)} />}
            action={
                wait?.kind === 'chat-question' ? (
                    <ButtonLink
                        to="/chats/$chatId"
                        params={{ chatId: wait.chatId }}
                        search={{ message: wait.messageId }}
                        size="sm"
                    >
                        {m.home_reply()}
                    </ButtonLink>
                ) : (
                    <ButtonLink to="/tasks/$taskId" params={{ taskId: task.id }} size="sm">
                        {m.home_open()}
                    </ButtonLink>
                )
            }
        >
            {task.stateReason === null ? null : (
                <span className="line-clamp-2 text-sm text-text-muted [overflow-wrap:anywhere]">
                    {taskCopy(task.stateReason)}
                </span>
            )}
        </NeedsYouItem>
    );
}

/** Protected inputs stay in the Wallet. Home shows the reason for the visit and one link to the current step. */
function WalletItem({ request }: { readonly request: ReadWalletRequest }) {
    return (
        <NeedsYouItem
            tintClassName={STATUS_TINT_CLASSES.warning}
            leading={<KeyRound aria-hidden />}
            title={walletRequestHeadline(request)}
            action={
                <ButtonLink to="/wallet" search={{ request: request.id }} size="sm">
                    {m.home_open_wallet_request()}
                </ButtonLink>
            }
        >
            {request.account === null ? null : (
                <span className="text-xs break-words text-text-muted">
                    {m.wallet_request_account({ account: request.account })}
                </span>
            )}
            {request.linkedTasks?.length ? (
                <WaitingTaskLinks tasks={request.linkedTasks} />
            ) : request.tasks.length === 0 ? null : (
                <span className="text-sm break-words text-text-muted">
                    {m.wallet_request_for({ tasks: request.tasks.join(', ') })}
                </span>
            )}
        </NeedsYouItem>
    );
}

/** Someone the organization invited; the link opens their approval, which still asks for the code they read out. */
function AccessRequestItem({ request }: { readonly request: AccessRequest }) {
    return (
        <NeedsYouItem
            tintClassName={STATUS_TINT_CLASSES.warning}
            leading={<UserRoundPlus aria-hidden />}
            title={m.home_waiting_for_access({ name: request.displayName })}
            action={
                <ButtonLink to="/members" search={{ request: request.id }} size="sm">
                    {m.access_approve()}
                </ButtonLink>
            }
        >
            {/* The dashboard's hint, as text. */}
            <span className="text-sm break-words text-text-muted">{request.email}</span>
        </NeedsYouItem>
    );
}

type AttentionEntry = NonNullable<FeatureDefinition['attention']>;

/** Calls one provider's hook; one component per provider keeps the rules of hooks with any number of them. */
function AttentionProbe({
    entry,
    onAttention,
}: {
    readonly entry: AttentionEntry;
    readonly onAttention: (id: string, attention: Attention) => void;
}) {
    const attention = entry.useAttention();
    useEffect(() => {
        onAttention(entry.id, attention);
    }, [entry.id, attention, onAttention]);
    return null;
}

/**
 * Every registered provider's count (failed runs, logins agents wait for, people asking to join…) as one line each
 * with a way to the view that shows exactly what it counts.
 */
function useAttentionItems() {
    const sources = useVisibleFeatures().flatMap((feature) =>
        feature.attention === undefined ? [] : [{ feature, entry: feature.attention }],
    );
    const [reported, setReported] = useState<ReadonlyMap<string, Attention>>(new Map());
    const [onAttention] = useState(() => (id: string, attention: Attention) => {
        setReported((previous) => {
            const known = previous.get(id);
            return known?.count === attention.count &&
                known.pending === attention.pending &&
                known.to === attention.to &&
                known.label === attention.label &&
                known.detail === attention.detail &&
                known.tone === attention.tone
                ? previous
                : new Map(previous).set(id, attention);
        });
    });
    const probes = sources.map(({ entry }) => (
        <AttentionProbe key={entry.id} entry={entry} onAttention={onAttention} />
    ));
    const items = sources.flatMap(({ feature, entry }) => {
        const attention = reported.get(entry.id);
        if (attention === undefined || attention.count === 0) return [];
        const label =
            attention.label ??
            entry.label?.(attention.count) ??
            `${feature.nav?.label() ?? feature.id}: ${String(attention.count)}`;
        return [{ id: entry.id, label, attention, tone: attention.tone ?? entry.tone ?? 'warning' }];
    });
    const pending = sources.some(({ entry }) => {
        const attention = reported.get(entry.id);
        return attention === undefined || attention.pending === true;
    });
    return { probes, items, pending };
}

/**
 * One row per actionable Wallet request, chat question or standalone task wait. Tasks with a known owner are
 * context for that owner, never a second request. Other features retain their own actions and counts.
 */
export function NeedsYou({ chats }: { readonly chats: readonly ReadChat[] | undefined }) {
    const { tasks } = useHomeTasks('awaiting-user');
    const waitingTasks = tasks ?? [];
    const canReadChats = useAllows(ENTITY_REQUIREMENTS.chat);
    const walletVisible = useAllows({ capability: KNOWN_CAPABILITIES.wallet, permission: 'wallet.read' });
    const wallet = useWallet(walletVisible);
    const walletRequests = walletVisible ? (wallet.data?.pending ?? []).filter(({ seenAt }) => seenAt === null) : [];
    const asking = (chats ?? []).flatMap((chat) =>
        chat.questions.filter((question) => !question.seen).map((question) => ({ chat, question })),
    );
    const homeChatIds = new Set((chats ?? []).map(({ id }) => id));
    const chatFallbacks = new Set<string>();
    const standalone = waitingTasks.filter((task) => {
        const wait = task.waitingFor;
        if (wait === undefined) return true;
        if (wait.kind === 'wallet' || !canReadChats || homeChatIds.has(wait.chatId)) return false;
        // A linked question in a chat outside Home's first page stays reachable once, through its exact link.
        if (chatFallbacks.has(wait.questionId)) return false;
        chatFallbacks.add(wait.questionId);
        return true;
    });
    const requests = useWaitingAccessRequests();
    const waitingPeople = requests ?? [];
    const help = useOpenHelpRequests();
    const { probes, items, pending } = useAttentionItems();
    const loading =
        chats === undefined ||
        tasks === undefined ||
        requests === undefined ||
        help === undefined ||
        pending ||
        (walletVisible && wallet.isPending);
    const count =
        walletRequests.length +
        asking.length +
        standalone.length +
        (help?.length ?? 0) +
        waitingPeople.length +
        items.length;
    const empty = count === 0;
    // Drawn once every source has answered: items arriving one by one grew the section, and moved all of Home below it,
    // once per source.
    return (
        <Section title={m.home_needs_you()} {...(loading || empty ? {} : { count })}>
            {probes}
            {loading ? (
                <Skeleton shape="block" className="h-14 w-full" />
            ) : empty ? (
                <EmptyState
                    variant="inline"
                    headingLevel={3}
                    icon={<CircleCheck aria-hidden />}
                    title={m.home_needs_you_empty()}
                />
            ) : (
                <ul className="flex flex-col gap-2">
                    {walletRequests.map((request) => (
                        <WalletItem key={request.id} request={request} />
                    ))}
                    {asking.map(({ chat, question }) => (
                        <QuestionItem
                            key={question.id}
                            chat={chat}
                            question={question}
                            tasks={waitingTasks.filter(
                                ({ waitingFor }) =>
                                    waitingFor?.kind === 'chat-question' &&
                                    waitingFor.chatId === chat.id &&
                                    waitingFor.questionId === question.id,
                            )}
                        />
                    ))}
                    {standalone.map((task) => (
                        <TaskItem key={task.id} task={task} />
                    ))}
                    <HelpRequestsSlot requests={help} />
                    {waitingPeople.map((request) => (
                        <AccessRequestItem key={request.id} request={request} />
                    ))}
                    {items.length === 0 ? null : (
                        <li>
                            {/* Counts from features: one calm surface with a line each, not a stack of alerts. */}
                            <ul
                                className={cx(
                                    'soft-surface flex flex-col divide-y divide-hairline',
                                    STATUS_TINT_CLASSES.warning,
                                )}
                            >
                                {items.map(({ id, label, attention, tone }) => (
                                    <li key={id} className="flex items-center gap-3 px-4 py-2.5">
                                        <CircleAlert
                                            aria-hidden
                                            className={cx(
                                                'size-4 shrink-0',
                                                tone === 'danger' ? 'text-danger' : 'text-warning',
                                            )}
                                        />
                                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                                            <span className="block text-sm font-medium">{label}</span>
                                            {attention.detail === undefined ? null : (
                                                <span className="block text-xs text-text-muted">
                                                    {attention.detail}
                                                </span>
                                            )}
                                        </span>
                                        <ButtonLink
                                            to={attention.to}
                                            search={attention.search ?? {}}
                                            size="sm"
                                            variant="ghost"
                                        >
                                            {m.home_review()}
                                        </ButtonLink>
                                    </li>
                                ))}
                            </ul>
                        </li>
                    )}
                </ul>
            )}
        </Section>
    );
}
