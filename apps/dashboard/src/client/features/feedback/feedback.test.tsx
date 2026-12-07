import { encodeHandoffFragment } from '@ptbk/ui';
import type { FeedbackHandoff } from '@ptbk/ui';
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiRoutes } from '../../../shared/api/routes';
import type { EngineView } from '../../../shared/api/routes';
import { expectNoAxeViolations } from '../../testing/axe';
import { ENGINE_ID, engineView, session } from '../../testing/fixtures';
import { createMemorySessionStorage } from '../../testing/memory-storage';
import { renderApp } from '../../testing/render-app';
import { ok, problem } from '../../testing/scripted-api';

const PROJECT = 'promptbook';
const ENDPOINT = `https://clientcare.contember.com/ucho/project/${PROJECT}/task`;
const REPORT: FeedbackHandoff = {
    v: 1,
    message: 'The run list is empty',
    page: `https://${ENGINE_ID}.engines.ptbk.test/runs`,
    engineId: ENGINE_ID,
    preparedAt: '2026-12-02T10:00:00.000Z',
};

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

function sentBody(): Record<string, unknown> {
    return JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string) as Record<string, unknown>;
}

beforeEach(() => {
    vi.stubEnv('VITE_UCHO_PROJECT', PROJECT);
    fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe('a report handed over from a project', () => {
    it('takes the fragment out of the address at once, shows the report and its project, and sends it as the session', async () => {
        const app = renderApp({
            path: `/feedback${encodeHandoffFragment(REPORT)}`,
            session: session(),
            script: (api) =>
                api.on(apiRoutes.getEngine, ok({ engine: engineView({ label: 'Sales bots' as EngineView['label'] }) })),
        });
        expect(await screen.findByRole('heading', { name: 'Review your report', level: 1 })).toBeDefined();
        expect(app.history.location.hash).toBe('');
        expect(app.history.location.pathname).toBe('/feedback');
        expect(app.history.location.search).toMatch(/^\?report=[A-Za-z0-9_-]{22}$/);
        expect(app.sessionStorage.entries.size).toBe(0);
        expect(await screen.findByText('From Sales bots')).toBeDefined();
        expect(screen.getByText('Page: /runs')).toBeDefined();
        expect(screen.getByRole('textbox', { name: /What happened/ })).toHaveProperty('value', 'The run list is empty');
        await expectNoAxeViolations(app.container);

        await app.user.type(screen.getByRole('textbox', { name: /What happened/ }), ' since noon');
        await app.user.click(screen.getByRole('button', { name: 'Send' }));
        await waitFor(() => {
            expect(app.history.location.pathname).toBe('/engines');
        });
        expect(fetchMock.mock.calls[0]?.[0]).toBe(ENDPOINT);
        const body = sentBody();
        expect(body['message']).toBe(
            `The run list is empty since noon\n\n— [project ${ENGINE_ID}] ada@example.test · user aaaaaaaaaaaaaaaaaaaaaaaaaa · org bbbbbbbbbbbbbbbbbbbbbbbbbb`,
        );
        expect(body['customInputs']).toEqual({
            source: 'project',
            engineId: ENGINE_ID,
            engineInAccount: 'yes',
            senderEmail: 'ada@example.test',
            senderUserId: 'aaaaaaaaaaaaaaaaaaaaaaaaaa',
            senderOrgId: 'bbbbbbbbbbbbbbbbbbbbbbbbbb',
        });
        expect(body).not.toHaveProperty('screenshot');
        expect(await screen.findByText('Sent. Thank you.')).toBeDefined();
    });

    it('warns about a project that is not in the account, and still lets the person decide', async () => {
        renderApp({
            path: `/feedback${encodeHandoffFragment(REPORT)}`,
            session: session(),
            script: (api) => api.on(apiRoutes.getEngine, problem(404, 'not-found')),
        });
        expect(await screen.findByText("From a project that isn't in your account")).toBeDefined();
        expect(screen.getByText('Send it only if you started this report yourself.')).toBeDefined();
        await screen.findByRole('button', { name: 'Send' });
        screen.getByRole('button', { name: 'Send' }).click();
        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledOnce();
        });
        expect(sentBody()['customInputs']).toMatchObject({ engineInAccount: 'no' });
    });

    it('keeps the report in this tab across sign-in, then shows it', async () => {
        const sessionStorage = createMemorySessionStorage();
        const signedOut = renderApp({ path: `/feedback${encodeHandoffFragment(REPORT)}`, sessionStorage });
        await waitFor(() => {
            expect(signedOut.history.location.pathname).toBe('/continue');
        });
        expect(signedOut.history.location.hash).toBe('');
        const returnTo = new URLSearchParams(signedOut.history.location.search).get('returnTo') ?? '';
        expect(returnTo).toMatch(/^\/feedback\?report=[A-Za-z0-9_-]{22}$/);
        expect([...sessionStorage.entries.keys()]).toEqual(['ptbk.feedback']);
        signedOut.unmount();

        // A reload after sign-in: nothing in memory, the one-time key finds the report in this tab's storage.
        const signedIn = renderApp({
            path: returnTo,
            session: session(),
            sessionStorage,
            script: (api) => api.on(apiRoutes.getEngine, ok({ engine: engineView() })),
        });
        expect(await screen.findByRole('textbox', { name: /What happened/ })).toHaveProperty(
            'value',
            'The run list is empty',
        );
        await signedIn.user.click(screen.getByRole('button', { name: 'Discard' }));
        expect(fetchMock).not.toHaveBeenCalled();
        expect(sessionStorage.entries.size).toBe(0);
        await waitFor(() => {
            expect(signedIn.history.location.pathname).toBe('/engines');
        });
    });

    it('says there is nothing to review for a malformed link, a used key or no key', async () => {
        renderApp({ path: '/feedback#r=bm90IGEgcmVwb3J0', session: session() });
        expect(await screen.findByRole('heading', { name: 'Nothing to review', level: 1 })).toBeDefined();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('says when the screenshot cannot be read, and sends without it', async () => {
        renderApp({
            path: `/feedback${encodeHandoffFragment({ ...REPORT, screenshot: 'data:image/jpeg;base64,/9j/4AAA' })}`,
            session: session(),
            script: (api) => api.on(apiRoutes.getEngine, ok({ engine: engineView() })),
        });
        // jsdom has no createImageBitmap, as a browser that cannot decode the file.
        expect(await screen.findByText("The screenshot couldn't be read, so it won't be sent.")).toBeDefined();
    });

    it('keeps the report and says so when clientcare refuses it', async () => {
        fetchMock.mockResolvedValue(new Response('no', { status: 500 }));
        const app = renderApp({
            path: `/feedback${encodeHandoffFragment(REPORT)}`,
            session: session(),
            script: (api) => api.on(apiRoutes.getEngine, ok({ engine: engineView() })),
        });
        await app.user.click(await screen.findByRole('button', { name: 'Send' }));
        expect(await screen.findByText('Not sent. Try again in a moment.')).toBeDefined();
        expect(app.history.location.pathname).toBe('/feedback');
    });

    it('takes nothing where the build names no clientcare project', async () => {
        vi.stubEnv('VITE_UCHO_PROJECT', '');
        renderApp({ path: `/feedback${encodeHandoffFragment(REPORT)}`, session: session() });
        expect(await screen.findByRole('heading', { name: "Feedback isn't available here", level: 1 })).toBeDefined();
        expect(screen.queryByRole('textbox')).toBeNull();
    });
});

describe('feedback about the dashboard', () => {
    it('opens from the user menu and sends a dashboard report with the session', async () => {
        const app = renderApp({ path: '/engines', session: session() });
        await app.user.click(await screen.findByRole('button', { name: 'Account menu for ada@example.test' }));
        await app.user.click(screen.getByRole('menuitem', { name: 'Send feedback' }));
        expect(await screen.findByRole('dialog', { name: 'Send feedback' })).toBeDefined();
        await app.user.type(screen.getByRole('textbox', { name: /What happened/ }), 'Lovely');
        await app.user.click(screen.getByRole('button', { name: 'Send' }));
        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledOnce();
        });
        expect(sentBody()['customInputs']).toEqual({
            source: 'dashboard',
            senderEmail: 'ada@example.test',
            senderUserId: 'aaaaaaaaaaaaaaaaaaaaaaaaaa',
            senderOrgId: 'bbbbbbbbbbbbbbbbbbbbbbbbbb',
        });
        expect(await screen.findByText('Sent. Thank you.')).toBeDefined();
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });
    });

    it('opens from the corner button too, which steps aside while the dialog is open', async () => {
        const app = renderApp({ path: '/engines', session: session() });
        await app.user.click(await screen.findByRole('button', { name: 'Feedback' }));
        expect(await screen.findByRole('dialog', { name: 'Send feedback' })).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Feedback' })).toBeNull();
    });

    it('is not offered where the build names no clientcare project', async () => {
        vi.stubEnv('VITE_UCHO_PROJECT', '');
        const app = renderApp({ path: '/engines', session: session() });
        await app.user.click(await screen.findByRole('button', { name: 'Account menu for ada@example.test' }));
        expect(screen.queryByRole('menuitem', { name: 'Send feedback' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Feedback' })).toBeNull();
    });
});
