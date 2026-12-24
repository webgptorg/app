import { describe, expect, it } from 'vitest';

import { EXTERNAL_ACTIVITY_PAGE_SIZE, externalActivityParams } from './external-activity-search';

describe('externalActivityParams', () => {
    it('asks for one page, and for every record only when showAll is set', () => {
        expect(externalActivityParams({})).toMatchObject({ showAll: 'false', limit: EXTERNAL_ACTIVITY_PAGE_SIZE });
        expect(externalActivityParams({ showAll: true, offset: 50 })).toMatchObject({ showAll: 'true', offset: 50 });
    });
});
