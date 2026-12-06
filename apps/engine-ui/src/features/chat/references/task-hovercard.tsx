import type { TaskId } from '@ptbk/engine-api';
import { PeekCard, STATUS_TINT_CLASSES } from '@ptbk/ui';
import type { PeekCardFact } from '@ptbk/ui';
import { Link } from '@tanstack/react-router';
import { ListTodo } from 'lucide-react';

import { m } from '../../../paraglide/messages';
import { chatTaskCopy } from '../../tasks/task-copy';
import { AgentChip } from './agent-chip';
import { formatClock, useElapsedMs } from './elapsed';
import { CHAT_TASK_STATUS_TONES, chatTaskStateLabel, chatTaskTone } from './task-status';
import type { ReadChatTask } from './thread-references';

function Timer({ task }: { readonly task: ReadChatTask }) {
    const elapsed = useElapsedMs(task.startedAt ?? '', task.endedAt);
    if (task.startedAt === null || elapsed === null) return <span>{m.chat_ref_not_started()}</span>;
    const clock = formatClock(elapsed);
    return (
        <span>
            {task.endedAt === null ? m.chat_ref_running_for({ elapsed: clock }) : m.chat_ref_took({ elapsed: clock })}
        </span>
    );
}

/** A resolved task's state, agent, live detail, timer and commit, with a link to the task. */
export function TaskHovercard({ task, taskId }: { readonly task: ReadChatTask; readonly taskId: TaskId }) {
    const tone = CHAT_TASK_STATUS_TONES[chatTaskTone(task.state)];
    const facts: PeekCardFact[] = [];
    if (task.agentId !== null) {
        facts.push({
            label: m.chat_ref_fact_agent(),
            value: <AgentChip agentKey={task.agentId} name={task.agentId} interactive={false} />,
        });
    }
    facts.push({ label: m.chat_ref_fact_time(), value: <Timer task={task} /> });
    if (task.commit !== null) {
        facts.push({ label: m.chat_ref_commit(), value: <span className="font-mono">{task.commit.slice(0, 7)}</span> });
    }
    return (
        <PeekCard
            kind={task.reopened ? `${m.chat_ref_kind_task()} · ${m.chat_ref_reopened()}` : m.chat_ref_kind_task()}
            icon={<ListTodo />}
            status={{ tone, label: chatTaskStateLabel(task.state) }}
            title={task.name}
            description={task.detail === null ? undefined : chatTaskCopy(task.detail)}
            facts={facts}
            tintClassName={STATUS_TINT_CLASSES[tone]}
            action={{
                label: m.chat_ref_open_task(),
                render: (props) => <Link {...props} to="/tasks/$taskId" params={{ taskId }} />,
            }}
        />
    );
}
