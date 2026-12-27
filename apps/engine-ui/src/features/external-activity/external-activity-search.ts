import {
    ExternalActivityGrouping,
    ExternalActivityOutcome,
    ExternalActivityPath,
    ExternalActivitySort,
} from '@ptbk/engine-api';
import type { ExternalActivityQuery } from '@ptbk/engine-api';
import { z } from 'zod';

const scope = z.string().min(1).max(2048).optional().catch(undefined);
export const ExternalActivitySearch = z.object({
    grouping: ExternalActivityGrouping.optional().catch(undefined),
    sort: ExternalActivitySort.optional().catch(undefined),
    showAll: z.boolean().optional().catch(undefined),
    outcome: ExternalActivityOutcome.optional().catch(undefined),
    agent: scope,
    task: scope,
    batch: scope,
    offset: z.number().int().min(0).max(10_000_000).optional().catch(undefined),
    record: ExternalActivityPath.optional().catch(undefined),
});
export type ExternalActivitySearch = z.output<typeof ExternalActivitySearch>;

export const EXTERNAL_ACTIVITY_PAGE_SIZE = 50;

export function externalActivityParams(search: ExternalActivitySearch, cards = false): ExternalActivityQuery {
    const { grouping, sort, showAll, outcome, agent, task, batch, offset } = search;
    return {
        grouping,
        sort,
        showAll: showAll ? 'true' : 'false',
        outcome: !cards && (outcome === 'planned' || outcome === 'in-progress') ? undefined : outcome,
        agent,
        task,
        batch,
        offset,
        limit: EXTERNAL_ACTIVITY_PAGE_SIZE,
    };
}
