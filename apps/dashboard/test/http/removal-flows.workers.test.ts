import { env } from 'cloudflare:workers';

import { createDatabase } from '../../src/adapters/db/client';
import { createD1AuthStore } from '../../src/adapters/db/d1-auth-store';
import { createD1BillingStore } from '../../src/adapters/db/d1-billing-store';
import { createD1MeteringStore } from '../../src/adapters/db/d1-metering-store';
import { createD1NotificationStore } from '../../src/adapters/db/d1-notification-store';
import { createD1RecipientDirectory } from '../../src/adapters/db/d1-recipient-directory';
import {
    createD1EngineStore,
    createD1LinkCodeStore,
    createD1PlatformEngineStore,
} from '../../src/adapters/db/d1-registration-store';
import { createD1RegistryReader } from '../../src/adapters/db/d1-registry-store';
import { createD1HeartbeatEngineReader } from '../../src/adapters/db/d1-status-store';
import { createD1TeamStore } from '../../src/adapters/db/d1-team-store';
import { createD1UnlinkNonceStore } from '../../src/adapters/db/d1-unlink-nonce-store';
import { createAuthHarness } from '../../src/testing/auth-harness';
import { describeRemovalFlows } from '../../src/testing/removal-flow-suite';

describeRemovalFlows('project removal on D1', () => {
    const db = createDatabase(env.DB);
    return {
        harness: createAuthHarness({
            store: createD1AuthStore(db),
            billingStore: createD1BillingStore(db),
            registration: {
                linkCodes: createD1LinkCodeStore(db),
                engines: createD1EngineStore(db),
                platformEngines: createD1PlatformEngineStore(db),
            },
            registry: createD1RegistryReader(db),
            heartbeatEngines: createD1HeartbeatEngineReader(db),
            teams: createD1TeamStore(db),
            metering: createD1MeteringStore(db),
            unlinkNonces: createD1UnlinkNonceStore(db),
            notifications: { store: createD1NotificationStore(db), directory: createD1RecipientDirectory(db) },
        }),
        async orgAudit(orgId) {
            const rows = await env.DB.prepare(
                'SELECT actor_user_id, actor_kind, action, target_id FROM org_audit_log WHERE org_id = ? ORDER BY created_at, rowid',
            )
                .bind(orgId)
                .all<{ actor_user_id: string; actor_kind: 'user' | 'engine'; action: string; target_id: string }>();
            return rows.results.map((row) => ({
                actorUserId: row.actor_user_id,
                actorKind: row.actor_kind,
                action: row.action,
                targetId: row.target_id,
            }));
        },
    };
});
