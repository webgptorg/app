import { METER_QUOTAS, QUOTAS, type MeterQuota, type OverLimit, type PlanName, type Quota } from '../../shared/billing';
import type { OrgId } from '../ids';
import type { BillingStore } from './billing-store';
import { resolvePlan } from './entitlements';
import type { PlanCatalogue, PlanEntitlements } from './plan-catalogue';

export interface OrgPlan {
    /** The plan to name to staff; null when the adapter has none per organization (billing `off` or `website`). */
    readonly plan: { readonly id: string; readonly name: PlanName | null } | null;
    /** `null` is unlimited. */
    readonly quotas: Readonly<Record<Quota | MeterQuota, number | null>>;
    readonly overLimit: OverLimit;
}

/**
 * What every organization holds under the deployment's billing adapter, read once for the staff console (D-44). The
 * entitlements port answers one organization at a time, which would cost a query per organization and quota there;
 * this resolves the same plans, so both always agree. Nothing else uses it.
 */
export interface OrgPlans {
    load(): Promise<(orgId: OrgId) => OrgPlan>;
}

export function createSubscriptionOrgPlans(deps: {
    readonly store: Pick<BillingStore, 'listSubscriptions'>;
    readonly catalogue: PlanCatalogue;
}): OrgPlans {
    return {
        async load() {
            const subscriptions = new Map(
                (await deps.store.listSubscriptions()).map((subscription) => [subscription.orgId, subscription]),
            );
            return (orgId) => {
                const plan = resolvePlan(deps.catalogue, subscriptions.get(orgId) ?? null);
                return { plan: { id: plan.id, name: plan.name }, quotas: plan.quotas, overLimit: plan.overLimit };
            };
        },
    };
}

/** Billing `off`: everyone holds the same grant, as `createFixedEntitlements` answers. */
export function createFixedOrgPlans(grant: PlanEntitlements): OrgPlans {
    const plan: OrgPlan = { plan: null, quotas: grant.quotas, overLimit: grant.overLimit };
    return { load: () => Promise.resolve(() => plan) };
}

const UNLIMITED = Object.fromEntries([...QUOTAS, ...METER_QUOTAS].map((quota) => [quota, null])) as Record<
    Quota | MeterQuota,
    null
>;

/** Billing `website`: unlimited and advisory, as `createAdvisoryEntitlements` answers; the licence says the rest. */
export const ADVISORY_ORG_PLANS: OrgPlans = {
    load: () => Promise.resolve(() => ({ plan: null, quotas: UNLIMITED, overLimit: 'warn' })),
};
