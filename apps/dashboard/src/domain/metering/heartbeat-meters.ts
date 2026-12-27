import { measureSummedPerProject, type Meter } from './meter';

/**
 * Heartbeat `specialists`: non-deleted project-authored agents, including disabled ones. A legacy total
 * cannot identify built-ins and must never be treated as a licensed count.
 */
export const agentsMeter: Meter = {
    id: 'agents',
    quotas: { org: 'agents.max', project: 'agents.per-project.max' },
    createdBy: 'engine',
    measure: (facts) => measureSummedPerProject(facts, (project) => project.heartbeat?.specialists ?? null),
};

/**
 * Heartbeat `members`: the people registered on the engine. Summed over projects, because the dashboard cannot tell
 * that two projects share a person; `people` is the de-duplicated count of those it invited.
 */
export const membersMeter: Meter = {
    id: 'members',
    quotas: { org: 'members.max', project: 'members.per-project.max' },
    createdBy: 'engine',
    measure: (facts) => measureSummedPerProject(facts, (project) => project.heartbeat?.members ?? null),
};
