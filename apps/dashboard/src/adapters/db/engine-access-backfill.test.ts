import { env } from 'cloudflare:workers';
import { describe, expect, inject, it } from 'vitest';

import { testAccount } from '../../testing/auth-store-contract';
import { createTestEngine, engineRecord } from '../../testing/test-engine';
import { createDatabase } from './client';
import { createD1AuthStore } from './d1-auth-store';

const BACKFILL = '0021_engine_access_backfill.sql';

// The migration copies v1's per-team access onto the team's one engine (ADR 0026); run again here over fresh rows.
describe('engine_access backfill', () => {
    it('copies each member’s access through the team’s engine, and nothing for `none` or a team without one', async () => {
        const migration = inject('migrations').find((candidate) => candidate.name === BACKFILL);
        expect(migration).toBeDefined();
        const org = testAccount();
        await createD1AuthStore(createDatabase(env.DB)).accounts.createAccount(org);
        const people = ['approved', 'waiting', 'none'].map((access) => ({
            access,
            user: testAccount(`${access}-${crypto.randomUUID()}@example.test`).user,
        }));
        const engine = engineRecord(await createTestEngine(), org.orgId);
        const team = crypto.randomUUID();
        const empty = crypto.randomUUID();
        await env.DB.batch([
            env.DB.prepare(
                'INSERT INTO engines (engine_id, org_id, public_key, hostname, mode, engine_version, status, created_at, updated_at, team_id) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)',
            ).bind(
                engine.engineId,
                org.orgId,
                engine.publicKey,
                engine.hostname,
                engine.mode,
                engine.engineVersion,
                'active',
                team,
            ),
            ...[team, empty].map((id) =>
                env.DB.prepare("INSERT INTO teams (id, org_id, name, created_at) VALUES (?, ?, 'T', 0)").bind(
                    id,
                    org.orgId,
                ),
            ),
            ...people.flatMap(({ access, user }) => [
                env.DB.prepare(
                    'INSERT INTO users (id, email, locale, created_at, webauthn_user_id) VALUES (?, ?, ?, 0, ?)',
                ).bind(user.id, user.email, user.locale, user.webauthnUserId),
                env.DB.prepare(
                    'INSERT INTO team_members (team_id, user_id, created_at, access) VALUES (?, ?, 7, ?)',
                ).bind(team, user.id, access),
                env.DB.prepare(
                    "INSERT INTO team_members (team_id, user_id, created_at, access) VALUES (?, ?, 7, 'waiting')",
                ).bind(empty, user.id),
            ]),
        ]);

        for (const query of migration?.queries ?? []) {
            await env.DB.prepare(query).run();
        }

        const rows = await env.DB.prepare(
            'SELECT engine_id, user_id, access, updated_at FROM engine_access WHERE engine_id = ? ORDER BY access',
        )
            .bind(engine.engineId)
            .all();
        expect(rows.results).toEqual([
            { engine_id: engine.engineId, user_id: people[0]?.user.id, access: 'approved', updated_at: 7 },
            { engine_id: engine.engineId, user_id: people[1]?.user.id, access: 'waiting', updated_at: 7 },
        ]);
        const all = await env.DB.prepare('SELECT count(*) AS n FROM engine_access WHERE user_id IN (?, ?, ?)')
            .bind(...people.map(({ user }) => user.id))
            .first<{ n: number }>();
        expect(all?.n).toBe(2);
    });
});
