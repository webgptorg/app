import { env } from 'cloudflare:workers';
import { describe, expect, inject, it } from 'vitest';

import { testAccount } from '../../testing/auth-store-contract';
import { createTestEngine, engineRecord } from '../../testing/test-engine';
import { createDatabase } from './client';
import { createD1AuthStore } from './d1-auth-store';

const MIGRATION = '0022_clean_removal.sql';

/** The migration's data statements; its schema statements already ran before the tests. */
function dataQueries(queries: readonly string[]): readonly string[] {
    return queries.filter((query) => /^\s*(--[^\n]*\n\s*)*(UPDATE|INSERT)\b/.test(query));
}

// ADR 0028: owner revocations become removals and every removed identity gets its tombstone; run again here.
describe('clean removal backfill', () => {
    it('turns owner revocations into removals with a tombstone, and leaves other engines alone', async () => {
        const migration = inject('migrations').find((candidate) => candidate.name === MIGRATION);
        expect(migration).toBeDefined();
        const queries = dataQueries(migration?.queries ?? []);
        expect(queries).toHaveLength(2);
        const org = testAccount();
        await createD1AuthStore(createDatabase(env.DB)).accounts.createAccount(org);
        const rows = await Promise.all(
            [
                ['suspended', 'owner-revoked'],
                ['suspended', 'platform-suspended'],
                ['active', null],
            ].map(async ([status, reason]) => ({
                engine: engineRecord(await createTestEngine(), org.orgId),
                status,
                reason,
            })),
        );
        await env.DB.batch(
            rows.map(({ engine, status, reason }) =>
                env.DB.prepare(
                    'INSERT INTO engines (engine_id, org_id, public_key, hostname, mode, engine_version, status, status_reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 42)',
                ).bind(
                    engine.engineId,
                    org.orgId,
                    engine.publicKey,
                    engine.hostname,
                    engine.mode,
                    engine.engineVersion,
                    status,
                    reason,
                ),
            ),
        );

        for (const query of queries) {
            await env.DB.prepare(query).run();
        }
        // Twice, as a re-run must change nothing.
        for (const query of queries) {
            await env.DB.prepare(query).run();
        }

        const [revoked, suspended, active] = rows.map((row) => row.engine);
        const reasons = await env.DB.prepare(
            'SELECT engine_id, status_reason FROM engines WHERE engine_id IN (?, ?, ?) ORDER BY engine_id',
        )
            .bind(revoked?.engineId, suspended?.engineId, active?.engineId)
            .all<{ engine_id: string; status_reason: string | null }>();
        expect(Object.fromEntries(reasons.results.map((row) => [row.engine_id, row.status_reason]))).toEqual({
            [revoked?.engineId ?? '']: 'removed',
            [suspended?.engineId ?? '']: 'platform-suspended',
            [active?.engineId ?? '']: null,
        });
        const tombstones = await env.DB.prepare(
            'SELECT engine_id, public_key, hostname, removed_at FROM engine_tombstones WHERE engine_id IN (?, ?, ?)',
        )
            .bind(revoked?.engineId, suspended?.engineId, active?.engineId)
            .all();
        expect(tombstones.results).toEqual([
            {
                engine_id: revoked?.engineId,
                public_key: revoked?.publicKey,
                hostname: revoked?.hostname,
                removed_at: 42,
            },
        ]);
    });
});
