import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { ProjectIntegration, ProjectIntegrations } from '@ptbk/engine-api';
import { DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../testing/render-with-providers';
import { createSecurityEngine, documentText } from '../../testing/security-engine';
import { problemResponse } from '../../testing/test-engine-api';
import { PROJECT_INTEGRATIONS_KEY } from './project-integrations-queries';

const capabilities = [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.projectIntegrations];
const updatedAt = '2026-11-02T09:00:00Z';
const common = { enabled: true, approved: true, status: 'ready', tools: [], skills: [], agents: [] };
const crm: ProjectIntegration = { ...common, name: 'crm', kind: 'http', url: 'https://example.com/mcp' };

function wallet(items: ProjectIntegration[], credentials: ProjectIntegrations['credentials'] = []) {
    const view: ProjectIntegrations = { items, credentials, imports: [], attention: [] };
    const engine = createSecurityEngine({ capabilities, seed: { projectIntegrations: view } });
    const api = engine.client.projectIntegrations;
    const write = vi.spyOn(api, 'manage');
    return { ...renderWithProviders({ path: '/wallet', engineApi: engine.client }), api, view, write };
}

async function accessSection() {
    return within(await screen.findByRole('region', { name: 'Server and skill access' }));
}

describe('project credentials in Wallet', { timeout: 30_000 }, () => {
    it('sends a key to the reviewed stdio environment variable and hides sources with no secret binding', async () => {
        const { user, write } = wallet([
            { ...common, name: 'local', kind: 'stdio', command: 'local-tool', envKey: 'TOOL_KEY' },
            { ...common, name: 'plain', kind: 'stdio', command: 'plain-tool' },
            { ...common, name: 'docs', kind: 'skill', url: './docs/SKILL.md' },
        ]);
        const section = await accessSection();
        expect(section.queryByText('plain')).toBeNull();
        expect(section.queryByText('docs')).toBeNull();
        expect(section.getByText('No keys saved yet.')).toBeDefined();
        await user.click(section.getByRole('button', { name: 'Set access' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Wallet access for local' }));
        expect(dialog.getByText('TOOL_KEY')).toBeDefined();
        expect(dialog.queryByRole('combobox')).toBeNull();
        expect(dialog.queryByLabelText(/^HTTP header/)).toBeNull();
        await user.type(dialog.getByLabelText(/^API key/), 'local-test-token');
        await user.click(dialog.getByRole('button', { name: 'Save' }));
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });
        expect(write.mock.calls[0]?.[0]).toEqual({
            op: 'credential',
            name: 'local',
            kind: 'api-key',
            value: 'local-test-token',
            item: { name: 'local', enabled: true, kind: 'stdio', command: 'local-tool', envKey: 'TOOL_KEY' },
        });
        expect(section.getByText('API key')).toBeDefined();
        expect(documentText()).not.toContain('local-test-token');
    });

    it('blocks malformed header names and forgets the previous secret when switching methods', async () => {
        const { user, write } = wallet([{ ...crm, kind: 'skill', url: 'http://example.com/SKILL.md' }]);
        const section = await accessSection();
        await user.click(section.getByRole('button', { name: 'Set access' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Wallet access for crm' }));
        expect(dialog.queryByRole('option', { name: 'Sign in with OAuth' })).toBeNull();
        const auth = dialog.getByRole('combobox');
        await user.selectOptions(auth, 'api-key');
        const save = dialog.getByRole('button', { name: 'Save' });
        const header = dialog.getByLabelText(/^HTTP header/);
        await user.type(dialog.getByLabelText(/^API key/), 'replaced-secret');
        await user.clear(header);
        await user.type(header, 'Bad header');
        expect(save.hasAttribute('disabled')).toBe(true);
        expect(dialog.getByText('Check the source, public arguments and access settings.')).toBeDefined();
        await user.clear(header);
        await user.type(header, 'X-Project-Key');
        expect(save.hasAttribute('disabled')).toBe(false);
        await user.selectOptions(auth, 'bearer');
        expect(documentText()).not.toContain('replaced-secret');
        expect(save.hasAttribute('disabled')).toBe(true);
        await user.type(dialog.getByLabelText(/^Bearer token/), 'new-test-token');
        await user.click(save);
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });
        expect(write).toHaveBeenCalledTimes(1);
        expect(write.mock.calls[0]?.[0]).toMatchObject({
            op: 'credential',
            name: 'crm',
            kind: 'bearer',
            value: 'new-test-token',
        });
        expect(write.mock.calls[0]?.[0]).not.toHaveProperty('header');
        expect(documentText()).not.toContain('new-test-token');
    });

    it('rotates a default-named credential without offering access to a skill with no destination', async () => {
        const { user, write } = wallet(
            [crm, { ...common, name: 'unresolved', kind: 'skill', status: 'error' }],
            [{ name: crm.name, kind: 'bearer', updatedAt }],
        );
        const section = await accessSection();
        expect(section.queryByText('unresolved')).toBeNull();
        expect(section.getByText('Bearer token')).toBeDefined();
        await user.click(section.getByRole('button', { name: 'Set access' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Wallet access for crm' }));
        expect(dialog.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);
        await user.selectOptions(dialog.getByRole('combobox'), 'api-key');
        await user.type(dialog.getByLabelText(/^API key/), 'rotated-key');
        await user.click(dialog.getByRole('button', { name: 'Save' }));
        await section.findByText('API key');
        expect(section.queryByText('Bearer token')).toBeNull();
        expect(write.mock.calls[0]?.[0]).toMatchObject({
            op: 'credential',
            name: crm.name,
            kind: 'api-key',
            item: { url: crm.url },
        });
        expect(documentText()).not.toContain('rotated-key');
    });

    it('recognizes a loopback OAuth completion only after the chosen alias was updated', async () => {
        const item = { ...crm, credential: 'work-login' };
        const { user, write, api, queryClient, view } = wallet(
            [item],
            [{ name: 'work-login', kind: 'oauth', updatedAt }],
        );
        const section = await accessSection();
        expect(section.getByText('Sign in with OAuth')).toBeDefined();
        await user.click(section.getByRole('button', { name: 'Set access' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Wallet access for crm' }));
        expect(dialog.getByText('work-login')).toBeDefined();
        await user.selectOptions(dialog.getByRole('combobox'), 'oauth');
        await user.type(dialog.getByLabelText(/^Client ID/), ' owner-client ');
        await user.click(dialog.getByRole('button', { name: 'Start sign-in' }));
        await dialog.findByRole('link');
        expect(write.mock.calls[0]?.[0]).toMatchObject({
            op: 'oauth',
            name: 'crm',
            clientId: 'owner-client',
            item: { credential: 'work-login' },
        });
        vi.spyOn(api, 'get').mockResolvedValue({
            kind: 'ok',
            data: { ...view, credentials: [{ name: 'work-login', kind: 'oauth', updatedAt: '2026-11-02T09:11:00Z' }] },
        });
        await queryClient.invalidateQueries({ queryKey: PROJECT_INTEGRATIONS_KEY });
        expect(await dialog.findByText('Changes saved.')).toBeDefined();
        expect(dialog.queryByLabelText(/^Return address/)).toBeNull();
        expect(write).toHaveBeenCalledTimes(1);
    });

    it('removes a bound credential by its Wallet name only after confirmation', async () => {
        const { user, write } = wallet(
            [{ ...crm, credential: 'work-key' }],
            [{ name: 'work-key', kind: 'api-key', updatedAt }],
        );
        const section = await accessSection();
        await user.click(section.getByRole('button', { name: 'Set access' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Wallet access for crm' }));
        await user.click(dialog.getByRole('button', { name: 'Cancel' }));
        const open = async () => {
            await user.click(section.getByRole('button', { name: 'Remove access' }));
            return within(await screen.findByRole('dialog', { name: 'Remove access for work-key?' }));
        };
        const first = await open();
        await user.click(first.getByRole('button', { name: 'Cancel' }));
        expect(write).not.toHaveBeenCalled();
        const confirm = await open();
        await user.click(confirm.getByRole('button', { name: 'Remove access' }));
        await section.findByText('No keys saved yet.');
        expect(write.mock.calls[0]?.[0]).toEqual({ op: 'forget-credential', name: 'work-key' });
    });

    it('keeps saved website logins accessible when project sources fail to load', async () => {
        const engine = createSecurityEngine({ capabilities });
        vi.spyOn(engine.client.projectIntegrations, 'get').mockImplementation(() => problemResponse('not-found'));
        renderWithProviders({ path: '/wallet', engineApi: engine.client });
        await screen.findByText('Could not load servers and skills.');
        expect(screen.getByRole('region', { name: 'Saved logins' })).toBeDefined();
    });
});
