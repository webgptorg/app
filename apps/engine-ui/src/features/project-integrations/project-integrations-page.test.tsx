import { KNOWN_CAPABILITIES, OWNER_PERMISSIONS } from '@ptbk/engine-api';
import type { ProjectIntegration, ProjectIntegrations } from '@ptbk/engine-api';
import { DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { expectNoAxeViolations } from '../../testing/axe';
import { createFakePopups } from '../../testing/fake-popups';
import { renderWithProviders } from '../../testing/render-with-providers';
import { createSecurityEngine, documentText } from '../../testing/security-engine';
import { problemResponse } from '../../testing/test-engine-api';

const path = '/settings/project-integrations';
const capabilities = [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.projectIntegrations];
const server: ProjectIntegration = {
    name: 'crm',
    kind: 'http',
    url: 'https://example.com/mcp',
    enabled: true,
    approved: true,
    status: 'ready',
    tools: ['contacts'],
    skills: ['Inspect company'],
    agents: ['Ada'],
};
const signal = () => AbortSignal.timeout(1000);

function renderSources(location = path, seed: Partial<ProjectIntegrations> = {}) {
    const engine = createSecurityEngine({
        capabilities,
        seed: { projectIntegrations: { items: [server], credentials: [], imports: [], attention: [], ...seed } },
    });
    const popups = createFakePopups();
    return {
        ...renderWithProviders({ path: location, engineApi: engine.client, popups }),
        popups,
        api: engine.client.projectIntegrations,
    };
}

describe('project-managed MCP servers and skills', { timeout: 30_000 }, () => {
    it('never asks old engines or members without the management permission for private settings', async () => {
        for (const settings of [
            { capabilities: DEFAULT_CAPABILITIES },
            { capabilities, permissions: OWNER_PERMISSIONS.filter((permission) => permission !== 'ai-tools.manage') },
        ]) {
            const engine = createSecurityEngine(settings);
            const read = vi.spyOn(engine.client.projectIntegrations, 'get');
            const app = renderWithProviders({ path: '/settings', engineApi: engine.client });
            await screen.findByRole('heading', { name: 'Settings' });
            expect(screen.queryByText('Manage servers and skills')).toBeNull();
            await app.router.navigate({ to: path });
            await waitFor(() => {
                expect(app.router.state.status).toBe('idle');
            });
            expect(screen.queryByText('Add MCP server')).toBeNull();
            expect(read).not.toHaveBeenCalled();
            app.unmount();
        }
    });
    it('reviews the exact local command before approval, then runs a test and removes the server', async () => {
        const { user, api, container } = renderSources(path, { items: [] });
        await user.click(await screen.findByRole('button', { name: 'Add MCP server' }));
        const editor = await screen.findByRole('dialog', { name: 'Add MCP server' });
        await user.type(within(editor).getByLabelText(/^Name/), 'local-search');
        await user.selectOptions(within(editor).getByLabelText('Connection'), 'stdio');
        await user.type(within(editor).getByLabelText(/^Program/), 'search');
        await user.type(within(editor).getByLabelText(/^Arguments/), '--stdio{Enter}two words');
        await user.click(within(editor).getByRole('button', { name: 'Save' }));
        expect(await screen.findByText('Approval required')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Test' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Approve' }));
        const confirmation = await screen.findByRole('dialog', { name: 'Approve local-search?' });
        expect(within(confirmation).getByText('["search","--stdio","two words"]')).toBeDefined();
        await user.click(within(confirmation).getByRole('button', { name: 'Approve' }));
        await user.click(await screen.findByRole('button', { name: 'Test' }));
        expect(await screen.findByText('Ready')).toBeDefined();
        expect(screen.getByText('USE MCP @local-search')).toBeDefined();
        await expectNoAxeViolations(container);
        await user.click(screen.getByRole('button', { name: 'Actions for local-search' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
        const remove = await screen.findByRole('dialog', { name: 'Remove local-search from the project?' });
        await user.click(within(remove).getByRole('button', { name: 'Remove' }));
        await waitFor(() => {
            expect(screen.queryByText('USE MCP @local-search')).toBeNull();
        });
        expect(await api.get(signal())).toMatchObject({ data: { items: [] } });
    });
    it('edits a skill without granting access to a single agent and never accepts a URL containing a secret', async () => {
        const { user, api } = renderSources();
        expect(await screen.findByText('SKILL MCP @crm {Inspect company}')).toBeDefined();
        await user.click(screen.getByRole('button', { name: 'Add skill' }));
        const editor = await screen.findByRole('dialog', { name: 'Add skill' });
        await user.type(within(editor).getByLabelText(/^Name/), 'review');
        const source = within(editor).getByLabelText(/^Skill folder/);
        await user.type(source, 'https://example.com/SKILL.md?token=invalid');
        const save = within(editor).getByRole('button', { name: 'Save' });
        expect(save.hasAttribute('disabled')).toBe(true);
        await user.clear(source);
        await user.type(source, './skills/review');
        await user.click(save);
        await screen.findByText('SKILL @review');
        await user.click(screen.getByRole('button', { name: 'Actions for review' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
        const edit = await screen.findByRole('dialog', { name: 'Edit review' });
        await user.click(within(edit).getByRole('checkbox'));
        await user.click(within(edit).getByRole('button', { name: 'Save' }));
        await screen.findByText('Disabled');
        expect(await api.get(signal())).toMatchObject({
            data: { items: [{ name: 'crm' }, { name: 'review', kind: 'skill', enabled: false, agents: [] }] },
        });
    });
    it('shows a preview without saving and requires a separate save after review', async () => {
        const { api, user } = renderSources(path + '?view=import', { imports: ['cursor'] });
        const dialog = await screen.findByRole('dialog', { name: 'Import MCP servers' });
        await user.click(within(dialog).getByRole('button', { name: 'Cursor' }));
        await within(dialog).findByText('example');
        expect(await api.get(signal())).toMatchObject({ data: { items: [{ name: 'crm' }] } });
        await user.click(within(dialog).getByRole('button', { name: 'Review' }));
        const form = await screen.findByRole('dialog', { name: 'Add MCP server' });
        await user.click(within(form).getByRole('button', { name: 'Save' }));
        const reopened = await screen.findByRole('dialog', { name: 'Import MCP servers' });
        expect(await within(reopened).findByText('Already in this project')).toBeDefined();
    });
    it('keeps secrets out of the page and mutation history, even on a passkey retry', async () => {
        const { api, popups, user, queryClient } = renderSources();
        const write = vi.spyOn(api, 'manage').mockImplementationOnce(() => problemResponse('step-up-required'));
        await user.click(await screen.findByRole('button', { name: 'Set access' }));
        const dialog = await screen.findByRole('dialog', { name: 'Wallet access for crm' });
        await user.selectOptions(within(dialog).getByRole('combobox'), 'api-key');
        const secret = 'secret-test-only-dont-cache';
        await user.type(within(dialog).getByLabelText(/^API key/), secret);
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        const prompt = await screen.findByRole('dialog', { name: 'Confirm it is you' });
        expect(documentText()).not.toContain(secret);
        await user.click(within(prompt).getByRole('button', { name: 'Continue with passkey' }));
        popups.confirm();
        await waitFor(() => {
            expect(write).toHaveBeenCalledTimes(2);
        });
        expect(write.mock.calls[1]?.[0]).toMatchObject({
            op: 'credential',
            name: 'crm',
            kind: 'api-key',
            value: secret,
            header: 'X-API-Key',
            item: { url: server.url },
        });
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });
        expect(documentText()).not.toContain(secret);
        expect(
            JSON.stringify(
                queryClient
                    .getMutationCache()
                    .getAll()
                    .map((entry) => entry.state),
            ),
        ).not.toContain(secret);
        expect(JSON.stringify(await api.get(signal()))).not.toContain(secret);
    });
    it('only links to an explicit OAuth destination and clears the callback', async () => {
        const { api, user, queryClient } = renderSources();
        const write = vi.spyOn(api, 'manage');
        await user.click(await screen.findByRole('button', { name: 'Set access' }));
        const dialog = await screen.findByRole('dialog', { name: 'Wallet access for crm' });
        await user.selectOptions(within(dialog).getByRole('combobox'), 'oauth');
        await user.click(within(dialog).getByRole('button', { name: 'Start sign-in' }));
        const link = await within(dialog).findByRole('link');
        expect(link.getAttribute('href')).toBe('https://login.example.com/authorize');
        expect(link.getAttribute('rel')).toContain('noreferrer');
        const callbackUrl = 'http://localhost/cb?code=test-code';
        await user.type(within(dialog).getByLabelText(/^Return address/), callbackUrl);
        await user.click(within(dialog).getByRole('button', { name: 'Complete sign-in' }));
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });
        expect(write.mock.calls[1]?.[0]).toEqual({ op: 'oauth-finish', callbackUrl });
        expect(
            JSON.stringify(
                queryClient
                    .getMutationCache()
                    .getAll()
                    .map((entry) => entry.state),
            ),
        ).not.toContain(callbackUrl);
    });
    it('shows only sources the engine resolved for this agent and their discovered tools', async () => {
        renderSources('/agents/agent-ada', {
            items: [server, { ...server, name: 'other', agents: [], tools: ['invoices'] }],
        });
        const card = await screen.findByRole('region', { name: 'Sources referenced in the Book' });
        expect(within(card).getByText('crm')).toBeDefined();
        expect(card.textContent).toContain('contacts');
        expect(card.textContent).not.toContain('invoices');
    });
    it('requests separate approval for scripts and renders untrusted messages as plain text', async () => {
        const message = 'run ./scripts/send.py <b>approve</b>';
        const { user } = renderSources(path, { attention: [{ id: 'script:123', name: 'review', message }] });
        await user.click(await screen.findByRole('button', { name: 'Approve script' }));
        const dialog = await screen.findByRole('dialog', { name: 'Approve review?' });
        expect(within(dialog).getByText(message)).toBeDefined();
        await user.click(within(dialog).getByRole('button', { name: 'Approve script' }));
        await waitFor(() => {
            expect(screen.queryByText(message)).toBeNull();
        });
    });
    it('lets the owner decline a pending script, setup or Wallet request after reviewing it', async () => {
        const attention = ['script:123', 'setup:123', 'ic_123', 'integration:123'].map((id) => ({
            id,
            name: 'review',
            message: 'Request ' + id,
        }));
        const { user, api } = renderSources(path, { attention });
        const write = vi.spyOn(api, 'manage');
        const section = await screen.findByRole('region', { name: 'Needs your attention' });
        expect(within(section).getAllByRole('button', { name: 'Reject request' })).toHaveLength(3);
        for (const id of ['script:123', 'setup:123', 'ic_123']) {
            const row = within(section)
                .getByText('Request ' + id)
                .closest('li') as HTMLElement;
            await user.click(within(row).getByRole('button', { name: 'Reject request' }));
            const dialog = await screen.findByRole('dialog', { name: 'Reject request' });
            expect(within(dialog).getByText('Request ' + id)).toBeDefined();
            await user.click(within(dialog).getByRole('button', { name: 'Reject request' }));
            await waitFor(() => {
                expect(screen.queryByText('Request ' + id)).toBeNull();
            });
            expect(write.mock.lastCall?.[0]).toEqual({ op: 'reject', id });
        }
        expect(within(section).getByText('Request integration:123')).toBeDefined();
        expect(write).toHaveBeenCalledTimes(3);
    });
    it('dismisses the post-setup offer separately from credential requests on Home', async () => {
        const { user, api } = renderSources('/', {
            imports: ['claude', 'codex'],
            attention: [{ name: 'crm', id: 'setup:123', message: 'Connect access' }],
        });
        const write = vi.spyOn(api, 'manage');
        const heading = await screen.findByRole('heading', { name: 'Import connections from Claude, Codex?' });
        const offer = heading.closest('[role="status"]');
        expect(offer?.classList.contains('soft-surface')).toBe(true);
        expect(offer?.classList.contains('[--tint:var(--status-info)]')).toBe(true);
        expect(write).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Hide this offer' }));
        await waitFor(() => {
            expect(screen.queryByText('Import connections from Claude, Codex?')).toBeNull();
        });
        expect(await screen.findByText('MCP servers and skills needing attention (1)')).toBeDefined();
        expect(await api.get(signal())).toMatchObject({ data: { imports: [], attention: [{ name: 'crm' }] } });
    });
    it('uploads configuration only on explicit preview, omits it from cache and withholds oversized files', async () => {
        const { user, api, queryClient } = renderSources(path + '?view=import');
        const dialog = await screen.findByRole('dialog', { name: 'Import MCP servers' });
        const write = vi.spyOn(api, 'manage');
        const fileInput = within(dialog).getByLabelText('Configuration file');
        const preview = within(dialog).getByRole('button', { name: 'Preview' });
        const tooLarge = new File(['a'.repeat(1_048_577)], 'settings.json');
        await user.upload(fileInput, tooLarge);
        await user.click(preview);
        expect(within(dialog).getByText(/up to 1 MiB/)).toBeDefined();
        const text = '[mcp_servers.company]\nurl = "https://example.com"\ntoken = "file-canary"';
        const selected = new File([text], 'config.toml');
        Object.defineProperty(selected, 'text', { value: () => Promise.resolve(text) });
        await user.upload(fileInput, selected);
        expect(write).not.toHaveBeenCalled();
        await user.click(preview);
        await within(dialog).findByText('example');
        expect(write.mock.calls[0]?.[0]).toEqual({ op: 'preview', source: 'toml', content: text });
        expect(
            JSON.stringify(
                queryClient
                    .getMutationCache()
                    .getAll()
                    .map((entry) => entry.state),
            ),
        ).not.toContain('file-canary');
        expect(documentText()).not.toContain('file-canary');
    });
    it('can remove a detached credential in Wallet', async () => {
        const { user, api } = renderSources('/wallet', {
            items: [],
            credentials: [{ name: 'removed-source', kind: 'bearer', updatedAt: '2026-12-01T10:00:00Z' }],
        });
        const section = await screen.findByRole('region', { name: 'Server and skill access' });
        await user.click(within(section).getByRole('button', { name: 'Remove access' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove access for removed-source?' });
        await user.click(within(confirm).getByRole('button', { name: 'Remove access' }));
        await waitFor(() => {
            expect(within(section).queryByText('removed-source')).toBeNull();
        });
        expect(await api.get(signal())).toMatchObject({ data: { credentials: [] } });
    });
});

describe('Project owner controls and recovery', { timeout: 30_000 }, () => {
    it('can enable and disable a server independently of its Book references', async () => {
        const { user, api } = renderSources();
        const write = vi.spyOn(api, 'manage');
        for (const [label, op] of [
            ['Disable', 'disable'],
            ['Enable', 'enable'],
        ] as const) {
            await user.click(await screen.findByRole('button', { name: 'Actions for crm' }));
            await user.click(await screen.findByRole('menuitem', { name: label }));
            await screen.findByText(op === 'disable' ? 'Disabled' : 'Not tested');
            expect(write.mock.lastCall?.[0]).toEqual({ op, name: 'crm' });
            expect(screen.queryByRole('button', { name: 'Test' }) !== null).toBe(op === 'enable');
            expect(screen.getByText('USE MCP @crm')).toBeDefined();
        }
    });
    it('shows the reviewed network destination and keeps a stale approval open until dismissed', async () => {
        const privateServer = {
            ...server,
            url: 'http://localhost:3030/admin',
            approved: false,
            status: 'needs-approval',
        };
        const { user, api } = renderSources(path, { items: [privateServer] });
        const write = vi.spyOn(api, 'manage').mockImplementationOnce(() => problemResponse('revision-conflict'));
        await user.click(await screen.findByRole('button', { name: 'Approve' }));
        const dialog = await screen.findByRole('dialog', { name: 'Approve crm?' });
        expect(within(dialog).getByText(privateServer.url)).toBeDefined();
        await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
        await screen.findByText('The configuration changed. Review it again before continuing.');
        expect(write.mock.calls[0]?.[0]).toEqual({
            op: 'approve',
            name: 'crm',
            item: { name: 'crm', kind: 'http', url: privateServer.url, enabled: true },
        });
        await user.keyboard('{Escape}');
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });
        expect(screen.getByText('Approval required')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Test' })).toBeNull();
    });
    it('can cancel a script decision without sending an answer and dismiss the import dialog', async () => {
        const { user, api, router } = renderSources(path, {
            attention: [{ id: 'script:123', name: 'review', message: 'Inspect script' }],
        });
        const write = vi.spyOn(api, 'manage');
        await user.click(await screen.findByRole('button', { name: 'Approve script' }));
        await screen.findByRole('dialog', { name: 'Approve review?' });
        await user.keyboard('{Escape}');
        await user.click(await screen.findByRole('button', { name: 'Import' }));
        await screen.findByRole('dialog', { name: 'Import MCP servers' });
        expect(router.state.location.search).toMatchObject({ view: 'import' });
        await user.keyboard('{Escape}');
        await waitFor(() => {
            expect(router.state.location.search).toEqual({});
        });
        expect(screen.getByText('Inspect script')).toBeDefined();
        expect(write).not.toHaveBeenCalled();
    });
    it('recovers from a failed read without allowing an import into an unknown inventory', async () => {
        const engine = createSecurityEngine({ capabilities });
        const read = vi
            .spyOn(engine.client.projectIntegrations, 'get')
            .mockImplementation(() => problemResponse('validation-failed'));
        const { user } = renderWithProviders({ path, engineApi: engine.client });
        await screen.findByText('Could not load servers and skills.');
        expect(screen.getByRole('button', { name: 'Import' }).hasAttribute('disabled')).toBe(true);
        read.mockRestore();
        await user.click(screen.getByRole('button', { name: 'Refresh' }));
        await screen.findByRole('button', { name: 'Add MCP server' });
        expect(screen.queryByText('Could not load servers and skills.')).toBeNull();
    });
    it('offers access in Settings when the engine lacks the standalone Wallet capability', async () => {
        const engine = createSecurityEngine({
            capabilities: capabilities.filter((ref) => ref.id !== 'wallet'),
            seed: { projectIntegrations: { items: [server], attention: [], imports: [], credentials: [] } },
        });
        const { user } = renderWithProviders({ path: '/settings', engineApi: engine.client });
        await user.click(await screen.findByRole('link', { name: 'Manage servers and skills' }));
        const access = await screen.findByRole('region', { name: 'Server and skill access' });
        expect(within(access).getByRole('button', { name: 'Set access' })).toBeDefined();
        expect(screen.queryByRole('link', { name: 'Wallet' })).toBeNull();
    });
    it.each([
        ['name-taken', 'This name is already taken.'],
        ['validation-failed', 'Check the source, public arguments and access settings.'],
        ['not-found', 'That did not work. Please try again.'],
    ] as const)('leaves an unsaved endpoint available for correction on %s', async (code, copy) => {
        const { user, api } = renderSources();
        vi.spyOn(api, 'manage').mockImplementationOnce(() => problemResponse(code));
        await user.click(await screen.findByRole('button', { name: 'Add MCP server' }));
        const editor = await screen.findByRole('dialog', { name: 'Add MCP server' });
        await user.type(within(editor).getByLabelText(/^Name/), 'search');
        const url = 'https://search.example.org/mcp';
        await user.type(within(editor).getByLabelText(/^Server URL/), url);
        await user.click(within(editor).getByRole('button', { name: 'Save' }));
        await screen.findByText(copy);
        expect(within(editor).getByDisplayValue(url)).toBeDefined();
        expect(await api.get(signal())).toMatchObject({ data: { items: [{ name: 'crm' }] } });
    });
    it('reports the engine import limit without showing the submitted configuration', async () => {
        const { user, api } = renderSources(path + '?view=import', { imports: ['cursor'] });
        vi.spyOn(api, 'manage').mockImplementationOnce(() => problemResponse('payload-too-large'));
        await user.click(await screen.findByRole('button', { name: 'Cursor' }));
        await screen.findByText('Choose a readable JSON or TOML file up to 1 MiB.');
        expect(screen.queryByText('Review before adding')).toBeNull();
    });
    it.each(['locked', 'offline'])('clears the submitted token when the Wallet is %s', async (reason) => {
        const { user, api, queryClient } = renderSources();
        const marker = 'token-secret-on-error';
        const write = vi.spyOn(api, 'manage');
        if (reason === 'locked') write.mockImplementationOnce(() => problemResponse('wallet-not-ready'));
        else write.mockRejectedValueOnce(new TypeError('Network unavailable'));
        await user.click(await screen.findByRole('button', { name: 'Set access' }));
        const dialog = await screen.findByRole('dialog', { name: 'Wallet access for crm' });
        await user.type(within(dialog).getByLabelText(/^Bearer token/), marker);
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await screen.findByText(
            reason === 'locked'
                ? "The Wallet isn't ready on the server, so nothing was saved."
                : 'That did not work. Please try again.',
        );
        expect(documentText()).not.toContain(marker);
        expect(
            JSON.stringify(
                queryClient
                    .getMutationCache()
                    .getAll()
                    .map((entry) => entry.state.variables),
            ),
        ).not.toContain(marker);
        expect(within(dialog).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);
    });
});
