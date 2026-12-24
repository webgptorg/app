import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installLocaleStorage } from '../../app/locale-storage';
import { setLocale } from '../../paraglide/runtime';
import { agentDescription } from './agent-description';

const CHATTER =
    'You are Chatter, the friendly conversational entry to this project. You talk with the user directly and know whom to ask; you speak for the project. The owner need not know how many tasks, agents or sessions exist: you find out, involve the responsible agent and report back. Agents keep their own authority, and you never bypass it.';
const EXPERT = 'The engine’s own expert on Promptbook.';

function agent(origin: string, description: string) {
    return { origin, profile: { description } };
}

describe('agentDescription in Czech', () => {
    beforeEach(async () => {
        installLocaleStorage(undefined);
        await setLocale('cs', { reload: false });
    });
    afterEach(async () => {
        await setLocale('en', { reload: false });
    });

    it('translates only the shipped descriptions of the shipped agents', () => {
        expect(agentDescription(agent('system', EXPERT))).toBe('Expert na práci s Promptbookem.');
        expect(agentDescription(agent('core', CHATTER))).toMatch(/^Chatter je první kontakt/u);
        expect(agentDescription(agent('user', EXPERT))).toBe(EXPERT);
        expect(agentDescription(agent('system', 'A custom persona.'))).toBe('A custom persona.');
        expect(agentDescription(agent('core', 'A custom persona.'))).toBe('A custom persona.');
    });
});
