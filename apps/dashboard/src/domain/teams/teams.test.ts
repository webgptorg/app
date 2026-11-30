import { describe, expect, it } from 'vitest';

import { orgIdSchema, teamIdSchema, userIdSchema } from '../ids';
import type { TeamStore } from './team-store';
import { deleteTeam } from './teams';

const ORG = orgIdSchema.parse('aaaaaaaaaaaaaaaaaaaaaaaaaa');
const TEAM = teamIdSchema.parse('tttttttttttttttttttttttttt');
const OWNER = { orgId: ORG, userId: userIdSchema.parse('uuuuuuuuuuuuuuuuuuuuuuuuuu'), orgRole: 'owner' } as const;

describe('deleteTeam', () => {
    it.each(['has-projects', 'not-found'] as const)('passes on %s and logs no deletion', async (outcome) => {
        const logged: string[] = [];
        const logger = {
            info: (event: string) => logged.push(event),
            warn: (event: string) => logged.push(event),
            error: (event: string) => logged.push(event),
        };
        const teams = { delete: () => Promise.resolve(outcome) } as unknown as TeamStore;
        const deps = {
            teams,
            clock: { nowMs: () => 0 },
            random: { bytes: (length: number) => new Uint8Array(length) },
            logger,
        };
        expect(await deleteTeam(deps, OWNER, TEAM)).toBe(outcome);
        expect(logged).toEqual([]);
    });
});
