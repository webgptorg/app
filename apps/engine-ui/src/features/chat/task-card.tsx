import { useLocale } from '@ptbk/ui';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';

import { cx } from '../../app/cx';
import { m } from '../../paraglide/messages';
import { chatTaskCopy } from '../tasks/task-copy';
import type { TaskView } from './message-views';
import { AgentChip } from './references/agent-chip';
import { CHAT_TASK_TINT_CLASSES, chatTaskTone, TaskStatus } from './references/task-status';
import type { ReadChatTask } from './references/thread-references';
import { useThreadReferences } from './references/thread-references';
import { Elapsed } from './steps-card';

function TaskTimer({ task }: { readonly task: ReadChatTask }) {
    const locale = useLocale();
    if (task.startedAt === null) return null;
    if (task.endedAt === null) return <Elapsed since={task.startedAt} />;
    return <span className="meta">{locale.formatDuration(Date.parse(task.endedAt) - Date.parse(task.startedAt))}</span>;
}

/**
 * Where a task came into the thread, with its live state from the thread record, which `chat.changed` refreshes. The
 * name stretches its link over the card without wrapping the assigned agent's separate link.
 */
export function TaskCard({ view }: { readonly view: TaskView }) {
    const canOpenTasks = useThreadReferences()?.canOpenTasks ?? false;
    const { task, agent } = view;
    const state = task?.state ?? 'unknown';
    const taskId = canOpenTasks ? (task?.taskId ?? null) : null;
    const detail = chatTaskCopy(task?.detail ?? '');
    const commit = task?.commit ?? null;
    return (
        <section
            aria-label={view.name}
            className={cx(
                'relative isolate flex w-full max-w-xl flex-col gap-1.5 px-3.5 py-2.5 soft-surface',
                CHAT_TASK_TINT_CLASSES[chatTaskTone(state)],
            )}
        >
            <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-text-muted">
                <TaskStatus state={state} />
                {task?.reopened === true ? <span>· {m.chat_ref_reopened()}</span> : null}
                <span className="ms-auto shrink-0">{task === null ? null : <TaskTimer task={task} />}</span>
            </div>
            <p className="min-w-0 font-medium break-words">
                {taskId === null ? (
                    view.name
                ) : (
                    <Link
                        to="/tasks/$taskId"
                        params={{ taskId }}
                        title={detail === '' ? undefined : detail}
                        className={cx(
                            'cursor-pointer text-inherit no-underline after:absolute after:inset-0 after:rounded-surface hover:underline',
                            'focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus',
                        )}
                    >
                        {view.name}
                        <ArrowUpRight aria-hidden className="ms-1 inline size-3.5 align-text-bottom text-text-muted" />
                    </Link>
                )}
            </p>
            {agent === null && detail === '' ? null : (
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm [&>a]:relative [&>a]:z-10">
                    {agent === null ? null : <AgentChip agentKey={agent.key} name={agent.name} />}
                    {detail === '' ? null : (
                        <span className="min-w-0 truncate text-text-muted" title={detail}>
                            {detail}
                        </span>
                    )}
                </div>
            )}
            {state === 'completed' && commit !== null ? (
                <div className="meta">
                    {m.chat_ref_commit()}{' '}
                    <span className="font-mono" title={commit}>
                        {commit.slice(0, 7)}
                    </span>
                </div>
            ) : null}
        </section>
    );
}
