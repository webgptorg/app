import { z } from 'zod';

import { defineRoute } from '../route';
import { openEnum, toTolerant } from '../tolerant';
import { KNOWN_CAPABILITIES } from './capability';

export const SCHEDULER_STATES = [
    'working',
    'evaluating',
    'paused',
    'stopping',
    'waiting-for-tools',
    'waiting-for-user',
    'waiting-for-task',
    'waiting-for-goals',
    'blocked',
    'no-goals',
    'discovery-disabled',
    'no-work',
] as const;

/** A read-only aggregate of the engine scheduler; no task names, run details or controls. */
export const SchedulerStatus = z.strictObject({
    state: z.enum(SCHEDULER_STATES),
    nextGoalAt: z.iso.datetime({ offset: true }).nullable(),
    nextTaskAt: z.iso.datetime({ offset: true }).nullable(),
});
export type SchedulerStatus = z.infer<typeof SchedulerStatus>;

export const SCHEDULER_STATUS_ROUTES = {
    getSchedulerStatus: defineRoute({
        id: 'getSchedulerStatus',
        method: 'GET',
        path: '/scheduler-status',
        summary: 'Read why the engine is idle and the next known automatic opportunities',
        permission: 'tasks.read',
        capability: KNOWN_CAPABILITIES.schedulerStatus,
        responses: {
            200: {
                kind: 'json',
                schema: SchedulerStatus,
                read: toTolerant(SchedulerStatus.extend({ state: openEnum(SCHEDULER_STATES) })),
            },
        },
    }),
} as const;
