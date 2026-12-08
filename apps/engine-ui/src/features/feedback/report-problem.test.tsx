import { decodeHandoffFragment } from '@ptbk/ui';
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTestEngineApi } from '../../testing/test-engine-api';
import { renderWithProviders } from '../../testing/render-with-providers';
import { expectNoAxeViolations } from '../../testing/axe';
import { openInNewTab, reportedPage, reportTarget } from './report-problem';

const ENGINE_ID = 'k3v6xq2mfz4pd7h5wn2rbtcayu';

function linkedEngine(dashboardUrl: string | null) {
    return createTestEngineApi({
        seed: {
            engine: { name: 'Lab', hostname: 'lab.engine.test', dashboardUrl, mode: 'tunnel', engineId: ENGINE_ID },
        },
    });
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('reportTarget', () => {
    it('needs an https dashboard and the engine ID', () => {
        const hostname = 'lab.ptbk.io';
        expect(reportTarget({ dashboardUrl: 'https://app.ptbk.io', engineId: ENGINE_ID, hostname })).toEqual({
            dashboardUrl: 'https://app.ptbk.io',
            engineId: ENGINE_ID,
            hostname,
        });
        expect(reportTarget(undefined)).toBeNull();
        expect(reportTarget({ dashboardUrl: null, engineId: ENGINE_ID, hostname })).toBeNull();
        expect(reportTarget({ dashboardUrl: 'https://app.ptbk.io', engineId: null, hostname })).toBeNull();
        expect(reportTarget({ dashboardUrl: 'http://app.ptbk.io', engineId: ENGINE_ID, hostname })).toBeNull();
        expect(reportTarget({ dashboardUrl: 'not a url', engineId: ENGINE_ID, hostname })).toBeNull();
    });

    it("has no entry in the desktop app, whose local shell can't receive a report", () => {
        const hostname = 'lab.ptbk.io';
        expect(reportTarget({ dashboardUrl: 'https://projects.localhost/', engineId: ENGINE_ID, hostname })).toBeNull();
        expect(reportTarget({ dashboardUrl: 'https://localhost:8444', engineId: ENGINE_ID, hostname })).toBeNull();
    });

    it("names the page by the engine's https address and path only", () => {
        expect(reportedPage('lab.ptbk.io', { origin: 'https://lab.ptbk.io', pathname: '/agents/ada' })).toBe(
            'https://lab.ptbk.io/agents/ada',
        );
        expect(reportedPage('lab.ptbk.io', { origin: 'http://127.0.0.1:4173', pathname: '//other.example/x' })).toBe(
            'https://lab.ptbk.io//other.example/x',
        );
    });

    it('opens the dashboard with no opener and no referrer', () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        openInNewTab('https://app.ptbk.io/feedback#r=x');
        expect(open).toHaveBeenCalledWith('https://app.ptbk.io/feedback#r=x', '_blank', 'noopener,noreferrer');
    });
});

describe('Report a problem', () => {
    it('hands the report to the dashboard in a fragment, with the page as origin and path, and calls no server', async () => {
        const openTab = vi.fn<(url: string) => void>();
        const { user, container, fetch } = renderWithProviders({
            path: '/settings?tab=wallet#secret',
            engineApi: linkedEngine('https://app.ptbk.test'),
            openTab,
        });
        await user.click(await screen.findByRole('button', { name: /Owner/ }));
        await user.click(screen.getByRole('menuitem', { name: 'Report a problem' }));
        const dialog = await screen.findByRole('dialog', { name: 'Report a problem' });
        expect(dialog.textContent).toContain('This project sends nothing itself');
        await expectNoAxeViolations(container);

        await user.type(screen.getByRole('textbox', { name: /What happened/ }), 'The wallet does not open');
        await user.click(screen.getByRole('button', { name: 'Continue on app.ptbk.test' }));
        await waitFor(() => {
            expect(openTab).toHaveBeenCalledOnce();
        });
        const url = new URL(openTab.mock.calls[0]?.[0] ?? '');
        expect(`${url.origin}${url.pathname}${url.search}`).toBe('https://app.ptbk.test/feedback');
        const report = decodeHandoffFragment(url.hash);
        expect(report).toMatchObject({
            v: 1,
            message: 'The wallet does not open',
            page: 'https://lab.engine.test/settings',
            engineId: ENGINE_ID,
        });
        expect(report).not.toHaveProperty('screenshot');
        expect(fetch).not.toHaveBeenCalled();
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).toBeNull();
        });
    });

    it('opens from the corner button too, which steps aside while the reporter is open', async () => {
        const { user } = renderWithProviders({
            path: '/settings',
            engineApi: linkedEngine('https://app.ptbk.test'),
            openTab: vi.fn<(url: string) => void>(),
        });
        await user.click(await screen.findByRole('button', { name: 'Feedback' }));
        expect(await screen.findByRole('dialog', { name: 'Report a problem' })).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Feedback' })).toBeNull();
    });

    it('is not offered without a dashboard to hand over to', async () => {
        const { user } = renderWithProviders({ path: '/settings', engineApi: linkedEngine(null) });
        await user.click(await screen.findByRole('button', { name: /Owner/ }));
        expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeDefined();
        expect(screen.queryByRole('menuitem', { name: 'Report a problem' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Feedback' })).toBeNull();
    });
});
