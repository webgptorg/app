import { AiToolId, AiToolListReader, KNOWN_CAPABILITIES, OWNER_PERMISSIONS } from '@ptbk/engine-api';
import { DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { expectNoAxeViolations } from '../../testing/axe';
import { renderWithProviders } from '../../testing/render-with-providers';
import { createSecurityEngine, documentText } from '../../testing/security-engine';

const TIMEOUT_MS = 20_000;
const ANTHROPIC_KEY = 'sk-ant-test-not-a-real-key-0000000000';

function renderPage(options: Parameters<typeof createSecurityEngine>[0] = {}, path = '/settings/ai-tools') {
    const engine = createSecurityEngine(options);
    return { ...renderWithProviders({ path, engineApi: engine.client }), engine };
}

const row = async (name: string) => (await screen.findByText(name, { selector: 'span' })).closest('li') as HTMLElement;

describe('Harnesses', { timeout: TIMEOUT_MS }, () => {
    it('lists each tool with its status, how it signs in and when it was checked', async () => {
        const { container } = renderPage();
        const claude = await row('Claude Code');
        expect(within(claude).getByText('Ready')).toBeDefined();
        expect(within(claude).getByText('Signed in as Claude Max')).toBeDefined();
        expect(within(await row('OpenAI Codex')).getByText('Uses an API key')).toBeDefined();
        const gemini = await row('Gemini CLI');
        expect(within(gemini).getByText('Not installed')).toBeDefined();
        expect(within(gemini).queryByRole('button', { name: 'Check now' })).toBeNull();
        expect(screen.getByText(/Promptbook never sees them/)).toBeDefined();
        await expectNoAxeViolations(container);
    });

    it('shows dynamic quota meters and opens provider settings only with the usage capability', async () => {
        const { user, engine, container } = renderPage({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.aiToolUsage],
        });
        const usage = vi.spyOn(engine.client.aiTools, 'usage');
        const check = vi.spyOn(engine.client.aiTools, 'check');
        const claude = await row('Claude Code');
        expect(await within(claude).findByRole('progressbar', { name: '5-hour limit' })).toHaveProperty('value', 41);
        expect(within(claude).getByRole('progressbar', { name: 'Weekly limit' })).toHaveProperty('value', 78);
        const link = within(claude).getByRole('link', { name: 'Provider settings' });
        expect(link.getAttribute('href')).toBe('https://claude.ai/settings/usage');
        expect(link.getAttribute('target')).toBe('_blank');
        await user.click(within(claude).getByRole('button', { name: 'Refresh usage' }));
        await waitFor(() => {
            expect(usage).toHaveBeenCalledWith(expect.anything(), true, expect.anything());
        });
        expect(check).not.toHaveBeenCalled();
        await expectNoAxeViolations(container);
    });

    it('hides unused installed tools by default and adds one explicitly without warning or a check action', async () => {
        const { user, container } = renderPage();
        expect(await row('Claude Code')).toBeDefined();
        expect(screen.queryByText('OpenCode')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Add harness' }));
        const opencode = await row('OpenCode');
        expect(within(opencode).getByText('Not configured')).toBeDefined();
        expect(within(opencode).queryByRole('button', { name: 'Check now' })).toBeNull();
        expect(within(opencode).queryByText('Needs sign-in')).toBeNull();
        await expectNoAxeViolations(container);
        await user.click(within(opencode).getByRole('button', { name: 'Set up' }));
        const dialog = await screen.findByRole('dialog', { name: 'Sign in to OpenCode' });
        await user.type(await within(dialog).findByRole('textbox'), 'example-code');
        await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
        expect(await screen.findByText('OpenCode signed in.')).toBeDefined();
        await waitFor(async () => {
            expect(within(await row('OpenCode')).getByText('Ready')).toBeDefined();
        });
        expect(screen.queryByText('Not configured')).toBeNull();
    });

    it('does not open sign-in for an unused tool from a URL or offer unconfigured tools to read-only admins', async () => {
        const first = renderPage({}, '/settings/ai-tools?signIn=opencode');
        expect(await row('Claude Code')).toBeDefined();
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => {
            expect(first.router.state.location.search).toEqual({});
        });
        first.unmount();
        renderPage({ permissions: OWNER_PERMISSIONS.filter((p) => p !== 'ai-tools.manage') });
        expect(await row('Claude Code')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Add harness' })).toBeNull();
        expect(screen.queryByText('OpenCode')).toBeNull();
    });

    it('checks a tool now and says so as a warning when the check finds a problem', async () => {
        const { user, engine } = renderPage();
        await user.click(within(await row('Claude Code')).getByRole('button', { name: 'Check now' }));
        expect(await screen.findByText('Claude Code works.')).toBeDefined();
        engine.controller.failAiToolCheck('codex', { code: 'quota-exceeded', message: 'You exceeded your quota.' });
        await user.click(within(await row('OpenAI Codex')).getByRole('button', { name: 'Check now' }));
        expect(await screen.findByText('OpenAI Codex needs attention.')).toBeDefined();
        const codex = await row('OpenAI Codex');
        await waitFor(() => {
            expect(within(codex).getByText('Out of quota or credit.')).toBeDefined();
        });
        expect(within(codex).getByText('You exceeded your quota.')).toBeDefined();
    });

    it('distinguishes temporary downtime from an API-credit problem, without a new sign-in request', async () => {
        const engine = createSecurityEngine();
        const [claude, codex] = engine.controller.aiTools();
        const list = AiToolListReader.parse({
            items: [
                {
                    ...claude,
                    status: 'error',
                    problem: { code: 'provider-unavailable', message: 'Provider down.' },
                    availability: { kind: 'temporary', recheckAt: '2026-12-19T05:21:00Z' },
                },
                {
                    ...codex,
                    status: 'error',
                    problem: { code: 'quota-exceeded', message: 'Out of API credit.' },
                    availability: { kind: 'budget' },
                },
            ],
        });
        vi.spyOn(engine.client.aiTools, 'list').mockResolvedValue({ kind: 'ok', data: list });
        const { container } = renderWithProviders({ path: '/settings/ai-tools', engineApi: engine.client });
        const temporary = await row('Claude Code');
        expect(within(temporary).getByText('Temporarily unavailable')).toBeDefined();
        expect(within(temporary).getByText(/This tool stays configured/)).toBeDefined();
        expect(within(temporary).getByText(/Next check:/)).toBeDefined();
        expect(within(temporary).queryByRole('button', { name: 'Sign in again' })).toBeNull();
        const budget = await row('OpenAI Codex');
        expect(within(budget).getByText('Out of credit')).toBeDefined();
        expect(within(budget).getByText(/Provider credits may need replenishing/)).toBeDefined();
        expect(within(budget).queryByRole('button', { name: 'Sign in again' })).toBeNull();
        await expectNoAxeViolations(container);
    });

    it('signs an expired tool in again with a returned code, from the shared onboarding form', async () => {
        const { user, engine } = renderPage();
        engine.controller.expireAiToolSignIn('claude-code');
        const claude = await row('Claude Code');
        await user.click(await within(claude).findByRole('button', { name: 'Sign in again' }));
        const dialog = await screen.findByRole('dialog', { name: 'Sign in to Claude Code' });
        expect(within(dialog).getByText(/Open the Claude Code sign-in page/)).toBeDefined();
        await user.type(await within(dialog).findByRole('textbox'), 'code#123456');
        await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
        expect(await screen.findByText('Claude Code signed in.')).toBeDefined();
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });
        await waitFor(() => {
            expect(within(claude).getByText('Ready')).toBeDefined();
        });
    });

    it('takes an API key instead without ever showing or keeping it', async () => {
        const { user } = renderPage();
        await user.click(
            within(await row('Claude Code')).getByRole('button', { name: 'More actions for Claude Code' }),
        );
        await user.click(await screen.findByRole('menuitem', { name: 'Use an API key' }));
        const dialog = await screen.findByRole('dialog', { name: 'Sign in to Claude Code' });
        const field = await within(dialog).findByLabelText('Anthropic API key');
        await user.type(field, 'sk-ant-short');
        await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
        expect(await within(dialog).findByText(/did not accept this key/)).toBeDefined();
        await user.type(await within(dialog).findByLabelText('Anthropic API key'), ANTHROPIC_KEY);
        await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
        expect(await screen.findByText('Claude Code signed in.')).toBeDefined();
        expect(documentText()).not.toContain(ANTHROPIC_KEY);
        expect(within(await row('Claude Code')).getByText('Uses an API key')).toBeDefined();
    });

    it('signs a tool out from the overflow menu after confirming', async () => {
        const { user } = renderPage();
        await user.click(
            within(await row('OpenAI Codex')).getByRole('button', { name: 'More actions for OpenAI Codex' }),
        );
        await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
        const confirm = await screen.findByRole('dialog', { name: 'Sign OpenAI Codex out?' });
        await user.click(within(confirm).getByRole('button', { name: 'Sign out' }));
        expect(await screen.findByText('OpenAI Codex signed out.')).toBeDefined();
        await waitFor(async () => {
            expect(within(await row('OpenAI Codex')).getByText('Needs sign-in')).toBeDefined();
        });
    });

    it('opens the sign-in a link asks for, the way the tool signed in before', async () => {
        renderPage({}, '/settings/ai-tools?signIn=codex');
        const dialog = await screen.findByRole('dialog', { name: 'Sign in to OpenAI Codex' });
        expect(await within(dialog).findByLabelText('OpenAI API key')).toBeDefined();
    });

    it('shows admins the tools without any way to sign them in or out', async () => {
        const { user } = renderPage({ permissions: OWNER_PERMISSIONS.filter((p) => p !== 'ai-tools.manage') });
        const claude = await row('Claude Code');
        expect(within(claude).getByRole('button', { name: 'Check now' })).toBeDefined();
        expect(within(claude).queryByRole('button', { name: /More actions/ })).toBeNull();
        await user.click(within(claude).getByRole('button', { name: 'Check now' }));
        expect(await screen.findByText('Claude Code works.')).toBeDefined();
    });

    it('is not there on a project without the capability', async () => {
        renderWithProviders({
            path: '/settings/ai-tools',
            capabilities: Object.values(KNOWN_CAPABILITIES).filter((ref) => ref !== KNOWN_CAPABILITIES.aiTools),
        });
        expect(await screen.findByText(/not available/i)).toBeDefined();
    });

    it('asks for a configured sign-in on Home, ignoring the unused installed tool', async () => {
        const engine = createSecurityEngine();
        engine.controller.expireAiToolSignIn('claude-code');
        const { user } = renderWithProviders({ path: '/', engineApi: engine.client });
        expect(await screen.findByText('1 harness needs signing in')).toBeDefined();
        await user.click(screen.getByRole('link', { name: 'Review' }));
        expect(await screen.findByRole('heading', { level: 1, name: 'Harnesses' })).toBeDefined();
    });

    it('shows operational failures on Home, updates the reason, then clears a recovered tool', async () => {
        const engine = createSecurityEngine();
        const codex = AiToolId.parse('codex');
        engine.controller.failAiToolCheck(codex, { code: 'check-failed', message: 'A check failed.' });
        await engine.client.aiTools.check(codex, AbortSignal.timeout(1000));
        renderWithProviders({ path: '/', engineApi: engine.client });
        expect(await screen.findByText('1 harness needs attention')).toBeDefined();
        expect(await screen.findByText(/OpenAI Codex:.*check failed/i)).toBeDefined();
        engine.controller.failAiToolCheck(codex, { code: 'quota-exceeded', message: 'Quota.' });
        await engine.client.aiTools.check(codex, AbortSignal.timeout(1000));
        expect(await screen.findByText(/OpenAI Codex:.*quota/i)).toBeDefined();
        engine.controller.failAiToolCheck(codex, null);
        await engine.client.aiTools.check(codex, AbortSignal.timeout(1000));
        await waitFor(() => {
            expect(screen.queryByText('1 harness needs attention')).toBeNull();
        });
    });

    it('offers the sign-in on a chat reply that failed for it, to the owner only', async () => {
        const seed = {
            chats: [
                {
                    id: 'chat-tools',
                    createdAt: '2026-11-24T08:00:00Z',
                    entries: [
                        { type: 'message' as const, author: { kind: 'user' as const, key: 'user' }, content: 'Hi' },
                        { type: 'joined' as const, participant: { kind: 'agent' as const, key: 'agent-ada' } },
                    ],
                    recheck: {
                        cause: 'Claude Code needs signing in again before agents can answer.',
                        nextAt: '2030-01-01T00:00:00Z',
                        rounds: 1,
                        author: { kind: 'agent' as const, key: 'agent-ada' },
                        aiToolId: 'claude-code',
                    },
                },
            ],
        };
        const owner = renderWithProviders({
            path: '/chats/chat-tools',
            engineApi: createSecurityEngine({ seed }).client,
        });
        const link = await screen.findByRole('link', { name: 'Sign in again' });
        expect(link.getAttribute('href')).toBe('/settings/ai-tools?signIn=claude-code');
        owner.unmount();

        renderWithProviders({
            path: '/chats/chat-tools',
            engineApi: createSecurityEngine({
                seed,
                permissions: OWNER_PERMISSIONS.filter((p) => p !== 'ai-tools.manage'),
            }).client,
        });
        expect(await screen.findByText(/project owner can sign it in again/)).toBeDefined();
        expect(screen.queryByRole('link', { name: 'Sign in again' })).toBeNull();
    });
});

describe('named Harnesses', { timeout: TIMEOUT_MS }, () => {
    it('can add a separate connection for an existing provider without reopening onboarding', async () => {
        const { user, engine } = renderPage({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.aiToolManagement],
        });
        await screen.findByText('claude-code');
        await user.click(screen.getByRole('button', { name: 'Add harness' }));
        const add = await screen.findByRole('dialog', { name: 'Add harness' });
        await user.selectOptions(within(add).getByRole('combobox'), 'claude-code');
        await user.clear(within(add).getByRole('textbox'));
        await user.type(within(add).getByRole('textbox'), 'backup-claude');
        await user.click(within(add).getByRole('button', { name: 'Add harness' }));
        await screen.findByRole('dialog', { name: 'Sign in to Claude Code' });
        const result = await engine.client.aiTools.inventory(new AbortController().signal);
        expect(result.kind).toBe('ok');
        if (result.kind === 'ok')
            expect(
                result.data.items.filter((item) => item.variant === 'claude-code').map((item) => item.instanceName),
            ).toEqual(['claude-code', 'backup-claude']);
    });
});

describe('managing named Harnesses', { timeout: TIMEOUT_MS }, () => {
    const MANAGED = { capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.aiToolManagement] };

    const names = async (engine: ReturnType<typeof createSecurityEngine>) => {
        const result = await engine.client.aiTools.inventory(new AbortController().signal);
        if (result.kind !== 'ok') throw new Error('inventory failed');
        return result.data.items.map((item) => `${item.instanceName}${item.enabled ? '' : ' (off)'}`);
    };

    const choose = async (user: ReturnType<typeof renderPage>['user'], tool: string, action: string) => {
        await user.click(within(await row(tool)).getByRole('button', { name: `More actions for ${tool}` }));
        await user.click(await screen.findByRole('menuitem', { name: action }));
    };

    it('renames a connection and refuses a name the engine would not accept', async () => {
        const { user, engine } = renderPage(MANAGED);
        await choose(user, 'Claude Code', 'Rename');
        const dialog = await screen.findByRole('dialog', { name: 'Rename' });
        const field = within(dialog).getByRole('textbox');
        await user.clear(field);
        await user.type(field, 'Not a name!');
        expect(within(dialog).getByRole('button', { name: 'Save name' })).toHaveProperty('disabled', true);
        await user.clear(field);
        await user.type(field, 'main-claude');
        await user.click(within(dialog).getByRole('button', { name: 'Save name' }));
        await waitFor(() => {
            expect(screen.queryByRole('dialog', { name: 'Rename' })).toBeNull();
        });
        expect((await names(engine))[0]).toBe('main-claude');
    });

    it('moves connections in priority order, offering only the moves that exist', async () => {
        const { user, engine } = renderPage(MANAGED);
        const before = await names(engine);
        await user.click(
            within(await row('Claude Code')).getByRole('button', { name: 'More actions for Claude Code' }),
        );
        expect(await screen.findByRole('menuitem', { name: 'Move down' })).toBeDefined();
        expect(screen.queryByRole('menuitem', { name: 'Move up' })).toBeNull();
        await user.click(screen.getByRole('menuitem', { name: 'Move down' }));
        await waitFor(async () => {
            expect(await names(engine)).toEqual([before[1], before[0], ...before.slice(2)]);
        });
        await choose(user, 'Claude Code', 'Move up');
        await waitFor(async () => {
            expect(await names(engine)).toEqual(before);
        });
    });

    it('disables and enables a connection, and confirms before disabling the last one', async () => {
        const { user, engine } = renderPage(MANAGED);
        await choose(user, 'OpenAI Codex', 'Disable');
        await waitFor(async () => {
            expect(await names(engine)).toContain('codex (off)');
        });
        await choose(user, 'OpenAI Codex', 'Enable');
        await waitFor(async () => {
            expect(await names(engine)).toContain('codex');
        });
        const enabled = (await names(engine)).filter((name) => !name.endsWith('(off)'));
        for (const name of enabled.slice(1)) {
            const tool = name === 'codex' ? 'OpenAI Codex' : name === 'claude-code' ? 'Claude Code' : 'Gemini CLI';
            await choose(user, tool, 'Disable');
            await waitFor(async () => {
                expect(await names(engine)).toContain(`${name} (off)`);
            });
        }
        await choose(user, 'Claude Code', 'Disable');
        const confirm = await screen.findByRole('dialog', { name: 'Last enabled harness' });
        await user.click(within(confirm).getByRole('button', { name: 'Confirm change' }));
        await waitFor(async () => {
            expect(await names(engine)).toContain('claude-code (off)');
        });
    });

    it('removes a connection only after confirming', async () => {
        const { user, engine } = renderPage(MANAGED);
        await choose(user, 'OpenAI Codex', 'Remove');
        const confirm = await screen.findByRole('dialog', { name: 'Remove codex?' });
        await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
        expect(await names(engine)).toContain('codex');
        await choose(user, 'OpenAI Codex', 'Remove');
        await user.click(
            within(await screen.findByRole('dialog', { name: 'Remove codex?' })).getByRole('button', {
                name: 'Confirm change',
            }),
        );
        await waitFor(async () => {
            expect(await names(engine)).not.toContain('codex');
        });
    });

    it('opens sign-in from a link, checks, signs out and suggests a free name when the provider changes', async () => {
        const { user, router } = renderPage(MANAGED, '/settings/ai-tools?signIn=codex');
        const signIn = await screen.findByRole('dialog', { name: 'Sign in to OpenAI Codex' });
        await waitFor(() => {
            expect(router.state.location.search).toEqual({});
        });
        await user.keyboard('{Escape}');
        await waitFor(() => {
            expect(signIn.isConnected).toBe(false);
        });
        await user.click(within(await row('Claude Code')).getByRole('button', { name: 'Check now' }));
        await waitFor(async () => {
            expect(within(await row('Claude Code')).getByText('Ready')).toBeDefined();
        });
        await choose(user, 'OpenAI Codex', 'Sign out');
        await user.click(
            within(await screen.findByRole('dialog', { name: 'Sign OpenAI Codex out?' })).getByRole('button', {
                name: 'Sign out',
            }),
        );
        await waitFor(async () => {
            expect(within(await row('OpenAI Codex')).getByText('Needs sign-in')).toBeDefined();
        });
        await user.click(screen.getByRole('button', { name: 'Add harness' }));
        const add = await screen.findByRole('dialog', { name: 'Add harness' });
        await user.selectOptions(within(add).getByRole('combobox'), 'codex');
        expect(within(add).getByRole('textbox')).toHaveProperty('value', 'codex-2');
        await user.keyboard('{Escape}');
        await waitFor(() => {
            expect(screen.queryByRole('dialog', { name: 'Add harness' })).toBeNull();
        });
    });

    it('shows readers the connections without any way to change them', async () => {
        renderPage({ ...MANAGED, permissions: OWNER_PERMISSIONS.filter((p) => p !== 'ai-tools.manage') });
        expect(await row('Claude Code')).toBeDefined();
        expect(screen.getByText('claude-code')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Add harness' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'More actions for Claude Code' })).toBeNull();
    });
});
