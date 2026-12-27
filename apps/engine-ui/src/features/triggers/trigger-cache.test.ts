import type { ReadTrigger, TriggerId } from '@ptbk/engine-api';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import type { TriggerPageData } from './trigger-cache';
import { restoreTrigger, snapshotTrigger, updateCachedTrigger } from './trigger-cache';
import { triggerKeys } from './triggers-keys';

const A = 'trg-a' as TriggerId;
const B = 'trg-b' as TriggerId;

function trigger(id: TriggerId, name: string): ReadTrigger {
    return { id, name } as unknown as ReadTrigger;
}

const rename = (item: ReadTrigger): ReadTrigger => ({ ...item, name: `${item.name}!` });

describe('updateCachedTrigger', () => {
    it('changes the detail and every list page holding the trigger, and nothing else', () => {
        const queryClient = new QueryClient();
        const holding = triggerKeys.list({});
        const other = triggerKeys.list({ cursor: 'next' });
        const pending = triggerKeys.list({ cursor: 'pending' });
        queryClient.setQueryData(triggerKeys.detail(A), trigger(A, 'Daily'));
        queryClient.setQueryData<TriggerPageData>(holding, {
            items: [trigger(A, 'Daily'), trigger(B, 'Weekly')],
            nextCursor: null,
        });
        const untouched: TriggerPageData = { items: [trigger(B, 'Weekly')], nextCursor: null };
        queryClient.setQueryData<TriggerPageData>(other, untouched);
        // A list query that has not loaded yet holds no page.
        queryClient.getQueryCache().build(queryClient, { queryKey: pending });

        updateCachedTrigger(queryClient, A, rename);

        expect(queryClient.getQueryData<ReadTrigger>(triggerKeys.detail(A))?.name).toBe('Daily!');
        expect(
            queryClient.getQueryData<TriggerPageData>(holding)?.items.map((item) => (item as { name: string }).name),
        ).toEqual(['Daily!', 'Weekly']);
        expect(queryClient.getQueryData(other)).toBe(untouched);
        expect(queryClient.getQueryData(pending)).toBeUndefined();
    });

    it('leaves an uncached detail alone', () => {
        const queryClient = new QueryClient();
        updateCachedTrigger(queryClient, A, rename);
        expect(queryClient.getQueryData(triggerKeys.detail(A))).toBeUndefined();
    });
});

describe('snapshotTrigger and restoreTrigger', () => {
    it('puts the detail and the list pages back as they were', () => {
        const queryClient = new QueryClient();
        const list = triggerKeys.list({});
        queryClient.setQueryData(triggerKeys.detail(A), trigger(A, 'Daily'));
        queryClient.setQueryData<TriggerPageData>(list, { items: [trigger(A, 'Daily')], nextCursor: null });
        const snapshot = snapshotTrigger(queryClient, A);

        updateCachedTrigger(queryClient, A, rename);
        restoreTrigger(queryClient, snapshot);

        expect(queryClient.getQueryData<ReadTrigger>(triggerKeys.detail(A))?.name).toBe('Daily');
        expect(queryClient.getQueryData<TriggerPageData>(list)?.items).toHaveLength(1);
    });
});
