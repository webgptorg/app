import { createAuthHarness } from '../../src/testing/auth-harness';
import { createMemoryAuthStore } from '../../src/testing/memory-auth-store';
import { createMemoryBillingStore } from '../../src/testing/memory-billing-store';
import { createMemoryRegistrationStores } from '../../src/testing/memory-registration-store';
import { createMemoryTeamStore } from '../../src/testing/memory-team-store';
import { describeRemovalFlows } from '../../src/testing/removal-flow-suite';

describeRemovalFlows('project removal on the in-memory stores', () => {
    const store = createMemoryAuthStore();
    const registration = createMemoryRegistrationStores({ orgExists: (orgId) => store.state.orgs.has(orgId) });
    const teams = createMemoryTeamStore({ auth: store.state, registration: registration.state });
    return {
        harness: createAuthHarness({
            store,
            billingStore: createMemoryBillingStore({ org: (orgId) => store.state.orgs.get(orgId) }),
            registration,
            teams,
        }),
        orgAudit: (orgId) =>
            Promise.resolve(
                registration.state.orgAudit
                    .filter((entry) => entry.orgId === orgId)
                    .map(({ actorUserId, actorKind, action, targetId }) => ({
                        actorUserId,
                        actorKind,
                        action,
                        targetId,
                    })),
            ),
    };
});
