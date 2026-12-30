import { describe, expect, it } from 'vitest';

import { agentListParams, AgentListSearch, agentListGroups, builtInAgentParams } from './agent-list-search';

describe('AgentListSearch', () => {
    it('keeps valid values and sends every one of them to the engine', () => {
        const search = AgentListSearch.parse({
            q: '  lead ',
            status: 'running',
            visibility: 'public',
            sort: 'name',
            cursor: 'abc_-1',
        });
        expect(agentListParams(search)).toEqual({
            origin: 'content',
            q: 'lead',
            status: 'running',
            visibility: 'public',
            sort: 'name',
            cursor: 'abc_-1',
        });
    });

    it('falls back to defaults for anything it cannot use', () => {
        const search = AgentListSearch.parse({
            q: '   ',
            status: 'sleeping',
            visibility: 42,
            sort: 'random',
            cursor: '../etc',
            extra: 'kept by the router, ignored here',
        });
        expect(agentListParams(search)).toEqual({ origin: 'content', sort: '-updatedAt' });
    });
});

describe('canonical agent types and legacy shared links', () => {
    it('translates each type without breaking old combined built-in links', () => {
        const old = AgentListSearch.parse({ origin: 'built-in' });
        const core = AgentListSearch.parse({ origin: 'core' });
        const embedded = AgentListSearch.parse({ origin: 'built-in-agent' });
        const specialist = AgentListSearch.parse({ origin: 'own' });
        expect(builtInAgentParams(old).origin).toBe('core,system');
        expect(builtInAgentParams(core).origin).toBe('core');
        expect(builtInAgentParams(embedded).origin).toBe('system');
        expect(specialist.origin).toBe('specialist');
        expect(agentListGroups(specialist)).toEqual({ own: true, builtIn: false });
        expect(agentListGroups(AgentListSearch.parse({ origin: 'core' }))).toEqual({ own: false, builtIn: true });
        expect(agentListGroups(AgentListSearch.parse({ origin: 'built-in', cursor: 'next' }))).toEqual({
            own: false,
            builtIn: false,
        });
    });
});
