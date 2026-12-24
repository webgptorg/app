import type { IntegrationId, ReadIntegration } from '@ptbk/engine-api';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import type { IntegrationPageData } from './integration-cache';
import { restoreIntegration, snapshotIntegration, updateCachedIntegration } from './integration-cache';
import { integrationKeys } from './integrations-keys';

const A = 'int-a' as IntegrationId;
const B = 'int-b' as IntegrationId;

function integration(id: IntegrationId, name: string): ReadIntegration {
    return { id, name } as unknown as ReadIntegration;
}

function names(page: IntegrationPageData | undefined): string[] {
    return (page?.items ?? []).map((item) => item.name);
}

const rename = (item: ReadIntegration): ReadIntegration => ({ ...item, name: `${item.name}!` });

describe('updateCachedIntegration', () => {
    it('changes the detail and every list page holding the integration, and nothing else', () => {
        const queryClient = new QueryClient();
        const holding = integrationKeys.list({});
        const other = integrationKeys.list({ q: 'other' } as never);
        queryClient.setQueryData(integrationKeys.detail(A), integration(A, 'Mail'));
        queryClient.setQueryData<IntegrationPageData>(holding, {
            items: [integration(A, 'Mail'), integration(B, 'Chat')],
            nextCursor: null,
        });
        const untouched: IntegrationPageData = { items: [integration(B, 'Chat')], nextCursor: null };
        queryClient.setQueryData<IntegrationPageData>(other, untouched);

        updateCachedIntegration(queryClient, A, rename);

        expect(queryClient.getQueryData<ReadIntegration>(integrationKeys.detail(A))?.name).toBe('Mail!');
        expect(names(queryClient.getQueryData(holding))).toEqual(['Mail!', 'Chat']);
        expect(queryClient.getQueryData(other)).toBe(untouched);
    });

    it('leaves an uncached detail and an empty list alone', () => {
        const queryClient = new QueryClient();
        const list = integrationKeys.list({});
        // A list query that has not loaded yet holds no page.
        queryClient.getQueryCache().build(queryClient, { queryKey: list });
        updateCachedIntegration(queryClient, A, rename);
        expect(queryClient.getQueryData(integrationKeys.detail(A))).toBeUndefined();
        expect(queryClient.getQueryData(list)).toBeUndefined();
    });
});

describe('snapshotIntegration and restoreIntegration', () => {
    it('puts the detail and the list pages back as they were', () => {
        const queryClient = new QueryClient();
        const list = integrationKeys.list({});
        queryClient.setQueryData(integrationKeys.detail(A), integration(A, 'Mail'));
        queryClient.setQueryData<IntegrationPageData>(list, { items: [integration(A, 'Mail')], nextCursor: null });
        const snapshot = snapshotIntegration(queryClient, A);

        updateCachedIntegration(queryClient, A, rename);
        restoreIntegration(queryClient, snapshot);

        expect(queryClient.getQueryData<ReadIntegration>(integrationKeys.detail(A))?.name).toBe('Mail');
        expect(names(queryClient.getQueryData(list))).toEqual(['Mail']);
    });
});
