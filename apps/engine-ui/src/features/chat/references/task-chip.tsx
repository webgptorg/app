import { EntityChip, STATUS_TINT_CLASSES } from '@ptbk/ui';
import { Link } from '@tanstack/react-router';
import { ListTodo } from 'lucide-react';

import { CHAT_TASK_STATUS_TONES, chatTaskTone } from './task-status';
import { TaskHovercard } from './task-hovercard';
import { useThreadReferences } from './thread-references';

export interface TaskChipProps {
    /** The task's Book name, as `{name}` and `Chat.tasks` carry it. */
    readonly name: string;
    /** `false` inside another card: a quiet chip with no hovercard of its own. */
    readonly interactive?: boolean;
    readonly className?: string;
}

/**
 * A task by name, tinted by its live state. The thread's resolved ID opens the task, with the live hovercard on
 * hover or focus.
 */
export function TaskChip({ name, interactive = true, className }: TaskChipProps) {
    const references = useThreadReferences();
    const task = references?.tasks.get(name);
    const taskId = task?.taskId ?? null;
    const tone = CHAT_TASK_STATUS_TONES[task === undefined ? 'quiet' : chatTaskTone(task.state)];
    return (
        <EntityChip
            wrap
            label={name}
            leading={<ListTodo />}
            tintClassName={STATUS_TINT_CLASSES[tone]}
            {...(interactive && references?.canOpenTasks === true && task !== undefined && taskId !== null
                ? {
                      render: (props) => <Link {...props} to="/tasks/$taskId" params={{ taskId }} />,
                      hovercard: { label: name, content: <TaskHovercard task={task} taskId={taskId} /> },
                  }
                : { interactive: false })}
            className={className}
        />
    );
}
