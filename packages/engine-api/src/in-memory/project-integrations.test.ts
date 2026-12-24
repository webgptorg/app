import { describe, expect, it } from 'vitest';

import { KNOWN_CAPABILITIES } from '../capabilities/capability';
import {
    ManageProjectIntegrationsBody,
    ProjectIntegrationInput,
    ProjectIntegrationResult,
} from '../capabilities/project-integrations';
import { createInMemoryEngine, DEFAULT_CAPABILITIES } from '../in-memory-client';

const capabilities = [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.projectIntegrations];
const item = { name: 'local-search', enabled: true, kind: 'stdio', command: 'search', args: ['--local'] } as const;
const input = ProjectIntegrationInput.parse(item);
const signal = () => AbortSignal.timeout(1000);

describe('project-integrations@1', () => {
    it('refuses ambiguous targets and all credential echoes', () => {
        for (const bad of [
            { ...item, url: 'https://example.com' },
            { ...item, name: 'Not kebab' },
            { ...item, command: undefined },
            { ...item, secret: 'invalid' },
            { ...item, envKey: 'BAD KEY' },
            { name: 'docs', enabled: true, kind: 'skill' },
        ]) {
            expect(ProjectIntegrationInput.safeParse(bad).success).toBe(false);
        }
        expect(ManageProjectIntegrationsBody.safeParse({ op: 'approve', name: item.name }).success).toBe(false);
        expect(ProjectIntegrationResult.safeParse({ message: 'Done', value: 'invalid' }).success).toBe(false);
        expect(
            ProjectIntegrationResult.safeParse({ message: 'Go', authorizationUrl: 'javascript:invalid' }).success,
        ).toBe(false);
    });
    it('requires capability, owner permission and fresh verification on writes', async () => {
        const old = createInMemoryEngine({ capabilities: DEFAULT_CAPABILITIES }).client;
        expect(await old.projectIntegrations.get(signal())).toMatchObject({
            problem: { code: 'capability-not-supported' },
        });
        const member = createInMemoryEngine({
            capabilities,
            member: { role: 'member', permissions: ['integrations.manage'] },
        }).client;
        expect(await member.projectIntegrations.get(signal())).toMatchObject({ problem: { code: 'forbidden' } });
        expect(await member.projectIntegrations.manage({ op: 'dismiss' }, signal())).toMatchObject({
            problem: { code: 'forbidden' },
        });
        const stale = createInMemoryEngine({ capabilities, stepUp: 'required' }).client;
        expect(await stale.projectIntegrations.manage({ op: 'dismiss' }, signal())).toMatchObject({
            problem: { code: 'step-up-required' },
        });
    });
    it('rechecks the reviewed command, supports a complete round trip and never echoes a key', async () => {
        const api = createInMemoryEngine({ capabilities }).client.projectIntegrations;
        const manage = (body: ManageProjectIntegrationsBody) => api.manage(body, signal());
        const name = input.name;
        expect(await manage({ op: 'test', name })).toMatchObject({ problem: { code: 'not-found' } });
        expect(await manage({ op: 'save', item: input })).toMatchObject({ kind: 'ok' });
        expect(await manage({ op: 'test', name })).toMatchObject({ problem: { code: 'validation-failed' } });
        expect(await manage({ op: 'approve', name, item: { ...input, command: 'other' } })).toMatchObject({
            problem: { code: 'revision-conflict' },
        });
        expect(await manage({ op: 'approve', name, item: input })).toMatchObject({ kind: 'ok' });
        expect(await manage({ op: 'test', name })).toMatchObject({ kind: 'ok' });
        const marker = 'credential-never-echo-this';
        expect(
            JSON.stringify(await manage({ op: 'credential', name, item: input, kind: 'api-key', value: marker })),
        ).not.toContain(marker);
        const snapshot = await api.get(signal());
        expect(snapshot).toMatchObject({
            kind: 'ok',
            data: {
                items: [{ name, status: 'ready', approved: true, tools: ['search'] }],
                credentials: [{ name, kind: 'api-key' }],
            },
        });
        expect(JSON.stringify(snapshot)).not.toContain(marker);
        for (const op of ['disable', 'enable', 'forget-credential', 'remove'] as const) {
            expect(await manage({ op, name })).toMatchObject({ kind: 'ok' });
        }
        expect(await api.get(signal())).toMatchObject({ data: { items: [], credentials: [] } });
    });
    it('declines only an existing decision, leaving informational notices and other requests intact', async () => {
        const attention = ['script:1', 'setup:2', 'ic_3', 'integration:4'].map((id) => ({
            id,
            name: 'review',
            message: 'Waiting',
        }));
        const api = createInMemoryEngine({
            capabilities,
            seed: { projectIntegrations: { items: [], imports: [], credentials: [], attention } },
        }).client.projectIntegrations;
        const reject = (id: string) => api.manage({ op: 'reject', id }, signal());
        expect(await api.manage({ op: 'approve-script', id: 'setup:2' }, signal())).toMatchObject({
            problem: { code: 'not-found' },
        });
        expect(await reject('integration:4')).toMatchObject({ problem: { code: 'not-found' } });
        for (const id of ['script:1', 'setup:2', 'ic_3']) {
            expect(await reject(id)).toMatchObject({ kind: 'ok' });
            expect(await reject(id)).toMatchObject({ problem: { code: 'not-found' } });
        }
        expect(await api.get(signal())).toMatchObject({ data: { attention: [{ id: 'integration:4' }] } });
    });
    it('keeps preview separate from installation and handles a skill and an OAuth flow', async () => {
        const api = createInMemoryEngine({
            capabilities,
            seed: {
                projectIntegrations: {
                    items: [],
                    credentials: [],
                    imports: ['claude'],
                    attention: [{ name: 'skill', id: 'script:1', message: 'Review' }],
                },
            },
        }).client.projectIntegrations;
        const manage = (body: ManageProjectIntegrationsBody) => api.manage(body, signal());
        expect(await manage({ op: 'preview', source: 'claude' })).toMatchObject({
            data: { candidates: [{ name: 'example' }] },
        });
        expect(await manage({ op: 'dismiss' })).toMatchObject({ kind: 'ok' });
        expect(await manage({ op: 'approve-script', id: 'script:1' })).toMatchObject({ kind: 'ok' });
        expect(await api.get(signal())).toMatchObject({ data: { items: [], imports: [], attention: [] } });
        const skill = { name: 'pdf', kind: 'skill', enabled: true, url: './pdf/SKILL.md' } as const;
        await manage({ op: 'save', item: skill });
        await manage({ op: 'test', name: skill.name });
        expect(await api.get(signal())).toMatchObject({ data: { items: [{ skills: ['pdf'] }] } });
        const remote = { name: 'remote', kind: 'http', enabled: true, url: 'https://example.com/mcp' } as const;
        await manage({ op: 'save', item: remote });
        expect(await manage({ op: 'oauth', name: remote.name, item: remote })).toMatchObject({
            data: { authorizationUrl: 'https://login.example.com/authorize' },
        });
        expect(await manage({ op: 'oauth-finish', callbackUrl: 'https://example.com/callback' })).toMatchObject({
            kind: 'ok',
        });
    });
});
