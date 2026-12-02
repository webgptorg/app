import { Ed25519PublicKey, Hostname } from '@ptbk/protocol';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';

import { testAccount } from '../../testing/auth-store-contract';
import { describeRegistrationStoreContract } from '../../testing/registration-store-contract';
import { orgAuditEntryIdSchema, orgIdSchema, userIdSchema } from '../../domain/ids';
import { createDatabase } from './client';
import { createD1AuthStore } from './d1-auth-store';
import { createD1EngineStore, createD1LinkCodeStore, createD1PlatformEngineStore } from './d1-registration-store';
import { adminAuditLog, engineTombstones, linkCodes, orgAuditLog } from './schema';

describeRegistrationStoreContract('D1', () => {
    const db = createDatabase(env.DB);
    const accounts = createD1AuthStore(db).accounts;
    return {
        linkCodes: createD1LinkCodeStore(db),
        engines: createD1EngineStore(db),
        platformEngines: createD1PlatformEngineStore(db),
        async adminAudit(engineId) {
            const rows = await db
                .select()
                .from(adminAuditLog)
                .where(eq(adminAuditLog.targetId, engineId))
                .orderBy(adminAuditLog.createdAt)
                .all();
            return rows.map((row) => ({ ...row, adminUserId: userIdSchema.parse(row.adminUserId) }));
        },
        async addOrg() {
            const account = testAccount();
            await accounts.createAccount(account);
            return account.orgId;
        },
        async suspend(engine, reason) {
            await env.DB.prepare("UPDATE engines SET status = 'suspended', status_reason = ? WHERE engine_id = ?")
                .bind(reason, engine.engineId)
                .run();
        },
        async orgAudit(orgId) {
            const rows = await db
                .select()
                .from(orgAuditLog)
                .where(eq(orgAuditLog.orgId, orgId))
                .orderBy(orgAuditLog.createdAt)
                .all();
            return rows.map((row) => ({
                ...row,
                id: orgAuditEntryIdSchema.parse(row.id),
                orgId: orgIdSchema.parse(row.orgId),
            }));
        },
        async tombstone(engineId) {
            const row = await db.select().from(engineTombstones).where(eq(engineTombstones.engineId, engineId)).get();
            return row === undefined
                ? null
                : {
                      publicKey: Ed25519PublicKey.parse(row.publicKey),
                      hostname: Hostname.parse(row.hostname),
                      removedAt: row.removedAt,
                  };
        },
        async forgetEngine(engineId) {
            await env.DB.prepare('DELETE FROM engines WHERE engine_id = ?').bind(engineId).run();
        },
        async storedCommitment(codeHash) {
            const row = await db
                .select({ ownerSetupCommitment: linkCodes.ownerSetupCommitment })
                .from(linkCodes)
                .where(eq(linkCodes.codeHash, codeHash))
                .get();
            return row?.ownerSetupCommitment ?? null;
        },
    };
});
