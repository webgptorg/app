import { describe, expect, it } from 'vitest';

import { subscriptionRecord } from '../../testing/billing-store-contract';
import { TEST_PLANS } from '../../testing/billing-fixtures';
import type { OrgId } from '../ids';
import { ADVISORY_ORG_PLANS, createFixedOrgPlans, createSubscriptionOrgPlans } from './org-plans';
import { createPlanCatalogue, planCatalogueSchema, type PlanEntitlements } from './plan-catalogue';

const SUBSCRIBED = 'aaaaaaaaaaaaaaaaaaaaaaaaaa' as OrgId;
const CANCELED = 'bbbbbbbbbbbbbbbbbbbbbbbbbb' as OrgId;
const NEVER = 'cccccccccccccccccccccccccc' as OrgId;

describe('org plans', () => {
    it('resolves each organization’s subscription as the entitlements port does, from one read', async () => {
        const catalogue = createPlanCatalogue(planCatalogueSchema.parse(TEST_PLANS));
        const starter = catalogue.byId('starter');
        let reads = 0;
        const plans = createSubscriptionOrgPlans({
            catalogue,
            store: {
                listSubscriptions: () => {
                    reads++;
                    return Promise.resolve([
                        subscriptionRecord(SUBSCRIBED, { priceId: starter?.stripePriceId ?? '' }),
                        subscriptionRecord(CANCELED, { priceId: starter?.stripePriceId ?? '', status: 'canceled' }),
                    ]);
                },
            },
        });
        const planOf = await plans.load();
        expect(planOf(SUBSCRIBED)).toEqual({
            plan: { id: 'starter', name: starter?.name },
            quotas: starter?.quotas,
            overLimit: starter?.overLimit,
        });
        for (const orgId of [CANCELED, NEVER]) {
            expect(planOf(orgId)).toEqual({
                plan: { id: catalogue.none.id, name: null },
                quotas: catalogue.none.quotas,
                overLimit: catalogue.none.overLimit,
            });
        }
        expect(reads).toBe(1);
    });

    it('gives everyone the fixed grant with billing off, and unlimited advice with the website', async () => {
        const grant = {
            features: [],
            quotas: { 'engines.max': 3 },
            overLimit: 'warn',
        } as unknown as PlanEntitlements;
        expect((await createFixedOrgPlans(grant).load())(NEVER)).toEqual({
            plan: null,
            quotas: grant.quotas,
            overLimit: 'warn',
        });
        const advisory = (await ADVISORY_ORG_PLANS.load())(NEVER);
        expect(advisory.plan).toBeNull();
        expect(advisory.overLimit).toBe('warn');
        expect(Object.values(advisory.quotas).every((limit) => limit === null)).toBe(true);
    });
});
