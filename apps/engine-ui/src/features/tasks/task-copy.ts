import type { ReadTask } from '@ptbk/engine-api';

import { legacyEngineCopy } from '../../app/legacy-engine-copy';
import type { PatternCopy } from '../../app/legacy-engine-copy';
import { m } from '../../paraglide/messages';
import { getLocale } from '../../paraglide/runtime';

// Promptbook readiness and result text. These are display templates, not the states or names stored in a Book.
const exact = new Map<string, () => string>([
    ['Currently executing.', m.task_reason_executing],
    ['Running now.', m.task_reason_executing],
    ['Waiting for a website login the owner adds in the Wallet.', m.task_reason_wallet],
    ['Recurring work retired.', m.task_reason_retired],
    ['Cancelled without success; reopening it needs `TASK REOPEN` and `TASK STATUS todo`.', m.task_reason_cancelled],
    ['Unwritten placeholder (@@@); write the task before it can run.', m.task_reason_placeholder],
    ['Held as not ready.', m.task_reason_not_ready],
    ['Marked as failed; use `ptbk recover` to retry or acknowledge.', m.task_reason_failed],
    ['Interrupted work requires recovery (`ptbk recover`).', m.task_reason_recovery],
    ['Its prerequisites are settled; it continues where it stopped.', m.task_reason_prerequisites_settled],
    ['The task is part of a dependency cycle.', m.task_reason_cycle],
    ['Occurrence due.', m.task_reason_due],
    ['Ready.', m.task_reason_ready],
    ['Completed', m.task_state_done],
    ['Recovered a committed result.', m.task_reason_recovered_commit],
    ['executing', m.task_state_active],
    ['assigning', m.task_state_assigning],
    ['awaiting-user', m.task_state_awaiting_user],
    ['awaiting-task', m.task_state_waiting_dependency],
    ['needs-recovery', m.task_state_needs_recovery],
    ['failed', m.task_state_failed],
]);

const patterns: readonly PatternCopy[] = [
    [
        /^Waiting for (?:your|the user's) reply in the chat (\{.+\})\.$/u,
        ([, chat = '']) => m.task_reason_reply({ chat }),
    ],
    [
        /^Waiting for a website login for (.+) that the owner adds in the Wallet\.$/u,
        ([, site = '']) => m.task_reason_wallet_site({ site }),
    ],
    [/^Dependency (.+) was not found\.$/u, ([, dependency = '']) => m.task_reason_dependency_missing({ dependency })],
    [
        /^Waiting for (\{.+\}(?: \((?:cancelled|failed)\))?)\.$/u,
        ([, dependencies = '']) => m.task_reason_waiting_for({ dependencies }),
    ],
    [
        /^Checkpointed until its prerequisite (.+) is completed; it then continues where it stopped\.$/u,
        ([, dependencies = '']) => m.task_reason_checkpoint({ dependencies }),
    ],
    [/^Next occurrence at (.+)\.$/u, ([, time = '']) => m.task_reason_occurrence_at({ time })],
    [/^Earliest start (.+)\.$/u, ([, time = '']) => m.task_reason_earliest_start({ time })],
    [/^Not before (.+)$/u, ([, time = '']) => m.task_reason_not_before({ time })],
    [/^Completed (.+)$/u, ([, time = '']) => m.task_reason_completed_at({ time })],
    [/^The task source (.+) is not committed\.$/u, ([, path = '']) => m.task_reason_uncommitted({ path })],
    [
        /^The source filename (.+) cannot name its trace directory\.$/u,
        ([, path = '']) => m.task_reason_trace_name({ path }),
    ],
    [
        /^Its evidence directory (.+) would be shared with (.+) \(same source basename\)\.$/u,
        ([, path = '', files = '']) => m.task_reason_trace_conflict({ path, files }),
    ],
    [
        /^Shadowed: (.+) wins the same name "(.+)", so this copy is not a separate task\.$/u,
        ([, source = '', name = '']) => m.task_reason_shadowed({ source, name }),
    ],
    [/^Router is assigning routing \((.+)\)\.$/u, ([, task = '']) => m.task_reason_router_assigning({ task })],
];

export function taskCopy(text: string): string {
    return legacyEngineCopy(text, exact, patterns);
}

/** In chat cards an engine phase can head an otherwise free-form detail. */
export function chatTaskCopy(text: string): string {
    const separator = text.indexOf(' · ');
    if (separator === -1) return taskCopy(text);
    const phase = text.slice(0, separator);
    const translation = taskCopy(phase);
    return translation === phase ? taskCopy(text) : translation + text.slice(separator);
}

const dependencyLabels = new Map<string, () => string>([
    ['met', m.task_dependency_met],
    ['missing', m.task_dependency_missing],
    ['cycle', m.task_dependency_cycle],
    ['failed', m.task_dependency_failed],
    ['pending', m.task_dependency_pending],
]);

export function taskConditionCopy(condition: ReadTask['conditions'][number]): string {
    if (getLocale() === 'cs' && condition.kind === 'dependency') {
        const separator = condition.text.lastIndexOf(': ');
        const label = separator === -1 ? undefined : dependencyLabels.get(condition.text.slice(separator + 2));
        if (label !== undefined) {
            return m.task_dependency_fact({ name: condition.text.slice(0, separator), state: label() });
        }
    }
    return taskCopy(condition.text);
}

/** The engine's own update is a generated UI label, not a Book name. */
export function taskDisplayName(task: Pick<ReadTask, 'kind' | 'name'>): string {
    if (task.kind !== 'engine' || getLocale() !== 'cs') return task.name;
    const match = /^Update Promptbook (.+) → (.+)$/u.exec(task.name);
    return match === null ? task.name : m.task_update_title({ from: match[1] ?? '', to: match[2] ?? '' });
}
