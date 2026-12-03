import { EngineVersion } from '@ptbk/protocol';
import { env } from 'cloudflare:workers';

import { cryptoRandom } from '../crypto-random';
import { newOrgId, newUserId, type OrgId, type UserId } from '../../domain/ids';
import { describeOrganizationDirectoryStoreContract } from '../../testing/organization-directory-store-contract';
import { createTestEngine } from '../../testing/test-engine';
import { createDatabase } from './client';
import { createD1MeteringStore } from './d1-metering-store';
import { createD1OrganizationDirectoryStore } from './d1-organization-directory-store';
import { memberships, organizations, usageDailyEngines, usageDailyPeople, users } from './schema';

const db = createDatabase(env.DB);
const firstUser = new Map<OrgId, UserId>();

describeOrganizationDirectoryStoreContract('D1', () => ({
    store: createD1OrganizationDirectoryStore(db),
    metering: createD1MeteringStore(db),
    async addOrg({ name, createdAt }) {
        const orgId = newOrgId(cryptoRandom);
        await db.insert(organizations).values({ id: orgId, kind: 'team', name, createdAt });
        return orgId;
    },
    async addMember(orgId, email, role) {
        const userId = newUserId(cryptoRandom);
        await db.batch([
            db.insert(users).values({ id: userId, email, createdAt: 0 }),
            db.insert(memberships).values({ orgId, userId, role, createdAt: 0 }),
        ]);
        if (!firstUser.has(orgId)) firstUser.set(orgId, userId);
    },
    async addActiveDay(orgId, kind, day) {
        if (kind === 'person') {
            let userId = firstUser.get(orgId);
            if (userId === undefined) {
                userId = newUserId(cryptoRandom);
                await db.insert(users).values({ id: userId, email: `${userId}@ptbk.test`, createdAt: 0 });
                firstUser.set(orgId, userId);
            }
            await db.insert(usageDailyPeople).values({ day, orgId, userId });
            return;
        }
        const { engineId } = await createTestEngine();
        await db.insert(usageDailyEngines).values({
            day,
            engineId,
            orgId,
            beats: 1,
            firstBeatAt: 0,
            lastBeatAt: 0,
            engineVersion: EngineVersion.parse('1.0.0'),
            agents: 0,
            members: 0,
            setup: null,
            updateState: 'none',
            cpuLoad: 'low',
        });
    },
}));
