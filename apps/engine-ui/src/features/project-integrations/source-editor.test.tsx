import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { ProjectIntegration } from '@ptbk/engine-api';
import { DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../testing/render-with-providers';
import { createSecurityEngine } from '../../testing/security-engine';

function renderEditor(items: ProjectIntegration[] = [], importing = false) {
    const engine = createSecurityEngine({
        capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.projectIntegrations],
        seed: { projectIntegrations: { items, credentials: [], imports: [], attention: [] } },
    });
    const write = vi.spyOn(engine.client.projectIntegrations, 'manage');
    const { user } = renderWithProviders({
        path: '/settings/project-integrations' + (importing ? '?view=import' : ''),
        engineApi: engine.client,
    });
    return { user, write };
}

const remote: ProjectIntegration = {
    name: 'catalog',
    kind: 'http',
    url: 'https://catalog.example.com/mcp',
    enabled: true,
    approved: true,
    status: 'error',
    tools: [],
    skills: [],
    agents: [],
};

describe('Project source editor', { timeout: 30_000 }, () => {
    it('requires a distinct name and a valid public address before adding a legacy SSE endpoint', async () => {
        const { user, write } = renderEditor([remote]);
        await user.click(await screen.findByRole('button', { name: 'Add MCP server' }));
        const form = within(await screen.findByRole('dialog', { name: 'Add MCP server' }));
        const name = form.getByLabelText(/^Name/);
        const url = form.getByLabelText(/^Server URL/);
        const save = form.getByRole('button', { name: 'Save' });
        await user.selectOptions(form.getByLabelText('Connection'), 'sse');
        fireEvent.change(url, { target: { value: 'http://localhost:3030/sse' } });
        fireEvent.change(name, { target: { value: 'catalog' } });
        expect(form.getByText('This name is already taken.')).toBeDefined();
        expect(save.hasAttribute('disabled')).toBe(true);
        fireEvent.change(name, { target: { value: 'Bad name' } });
        expect(name.getAttribute('aria-invalid')).toBe('true');
        fireEvent.change(name, { target: { value: 'legacy' } });
        for (const value of [
            'not-a-url',
            'ftp://example.com',
            'https://user:pass@example.com',
            'https://example.com/#fragment',
            'https://example.com/path with space',
        ]) {
            fireEvent.change(url, { target: { value } });
            expect(url.getAttribute('aria-invalid')).toBe('true');
            expect(save.hasAttribute('disabled')).toBe(true);
        }
        expect(write).not.toHaveBeenCalled();
        fireEvent.change(url, { target: { value: 'http://localhost:3030/sse' } });
        await user.click(save);
        await screen.findByText('USE MCP @legacy');
        expect(write.mock.calls[0]?.[0]).toEqual({
            op: 'save',
            item: { kind: 'sse', url: 'http://localhost:3030/sse', name: 'legacy', enabled: true },
        });
        expect(screen.getByText('Problem')).toBeDefined();
        await user.click(screen.getByRole('button', { name: 'Approve' }));
        const review = within(await screen.findByRole('dialog', { name: 'Approve legacy?' }));
        expect(review.getByText('Legacy HTTP + SSE')).toBeDefined();
        expect(review.getByText('http://localhost:3030/sse')).toBeDefined();
        await user.click(review.getByRole('button', { name: 'Cancel' }));
        expect(write).toHaveBeenCalledTimes(1);
    });

    it('retains the saved Wallet alias while editing a local program and validates the variable name', async () => {
        const { user, write } = renderEditor([
            {
                name: 'inventory',
                kind: 'stdio',
                command: 'inventory-server',
                envKey: 'OLD_KEY',
                credential: 'inventory-key',
                enabled: true,
                approved: true,
                status: 'needs-credential',
                tools: [],
                skills: [],
                agents: [],
            },
        ]);
        expect(await screen.findByText('Access needed')).toBeDefined();
        expect(screen.getByText('["inventory-server"]')).toBeDefined();
        expect(screen.getByText('inventory-key')).toBeDefined();
        await user.click(screen.getByRole('button', { name: 'Actions for inventory' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
        const editor = within(await screen.findByRole('dialog', { name: 'Edit inventory' }));
        const variable = editor.getByLabelText('Environment variable for the Wallet key');
        const save = editor.getByRole('button', { name: 'Save' });
        fireEvent.change(variable, { target: { value: 'not valid' } });
        expect(variable.getAttribute('aria-invalid')).toBe('true');
        expect(save.hasAttribute('disabled')).toBe(true);
        fireEvent.change(variable, { target: { value: 'NEW_KEY' } });
        await user.click(save);
        await screen.findByText('NEW_KEY');
        expect(write.mock.calls[0]?.[0]).toMatchObject({
            op: 'save',
            item: {
                name: 'inventory',
                kind: 'stdio',
                command: 'inventory-server',
                args: [],
                envKey: 'NEW_KEY',
                credential: 'inventory-key',
            },
        });
    });

    it('drops a remote credential reference when a skill becomes a local directory', async () => {
        const { user, write } = renderEditor([
            { ...remote, kind: 'skill', url: 'https://example.com/SKILL.md', credential: 'catalog-key' },
        ]);
        await user.click(await screen.findByRole('button', { name: 'Actions for catalog' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
        const editor = within(await screen.findByRole('dialog', { name: 'Edit catalog' }));
        fireEvent.change(editor.getByLabelText(/^Skill folder/), { target: { value: './skills/catalog' } });
        await user.click(editor.getByRole('button', { name: 'Save' }));
        await screen.findByText('./skills/catalog');
        expect(write.mock.calls[0]?.[0]).toEqual({
            op: 'save',
            item: { kind: 'skill', name: 'catalog', enabled: true, url: './skills/catalog' },
        });
    });

    it('reports a file read failure locally and distinguishes a valid empty JSON preview', async () => {
        const { user, write } = renderEditor([], true);
        const dialog = within(await screen.findByRole('dialog', { name: 'Import MCP servers' }));
        const input = dialog.getByLabelText('Configuration file');
        const preview = dialog.getByRole('button', { name: 'Preview' });
        const bad = new File(['invalid'], 'broken.json');
        Object.defineProperty(bad, 'text', { value: () => Promise.reject(new Error('Cannot read file')) });
        await user.upload(input, bad);
        await user.click(preview);
        await dialog.findByText(/up to 1 MiB/);
        expect(write).not.toHaveBeenCalled();
        const text = '{"mcpServers":{}}';
        const good = new File([text], 'empty.json');
        Object.defineProperty(good, 'text', { value: () => Promise.resolve(text) });
        write.mockResolvedValueOnce({ kind: 'ok', data: { message: 'No entries' } });
        await user.upload(input, good);
        await user.click(preview);
        expect(await dialog.findByText('No supported sources found.')).toBeDefined();
        expect(write.mock.calls[0]?.[0]).toEqual({ op: 'preview', source: 'json', content: text });
        expect(dialog.queryByRole('button', { name: 'Review' })).toBeNull();
    });

    it('binds a renamed import to its own Wallet alias and keeps it disabled until enabled explicitly', async () => {
        const { user, write } = renderEditor([], true);
        write.mockResolvedValueOnce({
            kind: 'ok',
            data: {
                message: 'Review',
                candidates: [
                    {
                        name: 'private',
                        kind: 'http',
                        url: 'https://example.com/mcp',
                        credential: 'private',
                        enabled: false,
                    },
                ],
            },
        });
        const dialog = within(await screen.findByRole('dialog', { name: 'Import MCP servers' }));
        await user.click(dialog.getByRole('button', { name: 'Codex' }));
        await user.click(await dialog.findByRole('button', { name: 'Review' }));
        const editor = within(await screen.findByRole('dialog', { name: 'Add MCP server' }));
        fireEvent.change(editor.getByLabelText(/^Name/), { target: { value: 'imported' } });
        await user.click(editor.getByRole('button', { name: 'Save' }));
        await screen.findByRole('dialog', { name: 'Import MCP servers' });
        expect(write.mock.calls[1]?.[0]).toMatchObject({
            op: 'save',
            item: { name: 'imported', credential: 'imported', enabled: false },
        });
    });
});
