import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { notificationRoutes } from '../../../shared/api/notification-routes';
import type { NotificationView } from '../../../shared/api/notification-routes';
import { expectNoAxeViolations } from '../../testing/axe';
import {
    ENGINE_DOMAIN,
    ENGINE_ID,
    NOTIFICATION_PERMISSIONS,
    NOW,
    notificationView,
    session,
} from '../../testing/fixtures';
import { renderApp } from '../../testing/render-app';
import type { ScriptedApi } from '../../testing/scripted-api';
import { ok, problem } from '../../testing/scripted-api';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const OFFLINE = notificationView({ id: 'aaaaaaaaaaaaaaaaaaaaaaaaa2' });
const AGENTS = notificationView({
    id: 'aaaaaaaaaaaaaaaaaaaaaaaaa3',
    kind: 'agent-waiting',
    variant: null,
    count: 2,
    openedAt: NOW - 20 * MINUTE,
    updatedAt: NOW - 12 * MINUTE,
});
const JOINED = notificationView({
    id: 'aaaaaaaaaaaaaaaaaaaaaaaaa4',
    kind: 'people-change',
    variant: 'joined',
    project: null,
    openedAt: NOW - 6 * DAY,
    updatedAt: NOW - 6 * DAY,
    seen: true,
});

function signedIn(permissions: readonly string[] = NOTIFICATION_PERMISSIONS) {
    return session({ name: 'Acme', permissions: ['engine.read', ...permissions] });
}

/** The list as the server keeps it: marking seen flips the rows it named, and the next read shows it. */
function scriptInbox(rows: readonly NotificationView[]) {
    return (api: ScriptedApi) => {
        const seen = new Set<string>();
        api.on(notificationRoutes.listNotifications, () =>
            ok({
                notifications: rows.map((row) => ({ ...row, seen: row.seen || seen.has(row.id) })),
                otherOrgsWithUnseen: [],
            }),
        );
        api.on(notificationRoutes.markNotificationsSeen, (input) => {
            for (const id of input.body.ids) seen.add(id);
            return ok(undefined);
        });
    };
}

function rowLink(text: RegExp) {
    const link = screen.getAllByRole('link').find((candidate) => text.test(candidate.textContent));
    if (link === undefined) throw new Error(`no row for ${String(text)}`);
    return link;
}

describe('notifications page', () => {
    it('lists the organization’s notifications by day, with the project, the time and how long an outage lasts', async () => {
        const app = renderApp({
            path: '/notifications',
            session: signedIn(),
            script: scriptInbox([JOINED, OFFLINE, AGENTS]),
        });
        expect(await screen.findByRole('heading', { name: 'Notifications', level: 1 })).toBeTruthy();
        const today = within(await screen.findByRole('region', { name: 'Today' }));
        const items = today.getAllByRole('listitem');
        expect(items.map((item) => item.textContent)).toEqual([
            expect.stringMatching(/^Unread: 2 agents are waiting for you in Sales bot.*12 minutes ago/),
            expect.stringMatching(/^Unread: Sales bot is offline since .*Ongoing for 1 h 18 min.*1 hour ago/),
        ]);
        expect(screen.getByRole('heading', { name: /^\w+day, \w+ \d+$/, level: 2 })).toBeTruthy();
        const time = items[0]?.querySelector('time');
        expect(time?.getAttribute('dateTime')).toBe(new Date(AGENTS.updatedAt).toISOString());
        expect(time?.getAttribute('title')).toMatch(/2026/);
        const project = rowLink(/agents are waiting/);
        expect(project.getAttribute('href')).toBe(`https://${ENGINE_ID}.${ENGINE_DOMAIN}/`);
        expect(project.getAttribute('target')).toBe('_blank');
        expect(project.getAttribute('rel')).toBe('noopener noreferrer');
        expect(rowLink(/is offline/).getAttribute('href')).toBe(`/engines/${ENGINE_ID}`);
        expect(rowLink(/joined Acme/).getAttribute('href')).toBe('/people');
        // Looking is not reading: only following a row or "Mark all as read" marks anything seen.
        expect(app.api.callsTo(notificationRoutes.markNotificationsSeen)).toEqual([]);
        await expectNoAxeViolations(app.container);
    });

    it('marks a row seen when it is followed', async () => {
        const app = renderApp({ path: '/notifications', session: signedIn(), script: scriptInbox([OFFLINE, JOINED]) });
        await app.user.click(await screen.findByText(/is offline since/));
        expect(app.api.callsTo(notificationRoutes.markNotificationsSeen)).toEqual([{ body: { ids: [OFFLINE.id] } }]);
        await waitFor(() => {
            expect(app.history.location.pathname).toBe(`/engines/${ENGINE_ID}`);
        });
    });

    it('marks nothing when a seen row is followed', async () => {
        const app = renderApp({ path: '/notifications', session: signedIn(), script: scriptInbox([JOINED]) });
        await app.user.click(await screen.findByText('Someone new joined Acme'));
        await waitFor(() => {
            expect(app.history.location.pathname).toBe('/people');
        });
        expect(app.api.callsTo(notificationRoutes.markNotificationsSeen)).toEqual([]);
    });

    it('filters to unread and marks all as read', async () => {
        const app = renderApp({
            path: '/notifications',
            session: signedIn(),
            script: scriptInbox([OFFLINE, AGENTS, JOINED]),
        });
        const filter = await screen.findByRole('radiogroup', { name: 'Show' });
        await waitFor(() => {
            expect(within(filter).getByRole('radio', { name: 'Unread 2' })).toBeTruthy();
        });
        await app.user.click(within(filter).getByText(/^Unread/));
        expect(app.history.location.search).toBe('?show=unread');
        await waitFor(() => {
            expect(screen.queryByText('Someone new joined Acme')).toBeNull();
        });
        expect(screen.getByText(/agents are waiting/)).toBeTruthy();
        await app.user.click(screen.getByRole('button', { name: 'Mark all as read' }));
        expect(app.api.callsTo(notificationRoutes.markNotificationsSeen)).toEqual([
            { body: { ids: [OFFLINE.id, AGENTS.id] } },
        ]);
        expect(await screen.findByText("You're all caught up.")).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Mark all as read' })).toHaveProperty('disabled', true);
        await app.user.click(within(filter).getByText('All'));
        expect(await screen.findByText('Someone new joined Acme')).toBeTruthy();
        expect(app.history.location.search).toBe('');
    });

    it('opens on the unread filter from its link', async () => {
        renderApp({ path: '/notifications?show=unread', session: signedIn(), script: scriptInbox([OFFLINE, JOINED]) });
        expect(await screen.findByText(/is offline since/)).toBeTruthy();
        expect(screen.queryByText('Someone new joined Acme')).toBeNull();
    });

    it('is calm when nothing is open', async () => {
        const app = renderApp({ path: '/notifications', session: signedIn(), script: scriptInbox([]) });
        expect(await screen.findByText('Nothing needs you right now.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
        expect(screen.queryByRole('radiogroup', { name: 'Show' })).toBeNull();
        await expectNoAxeViolations(app.container);
    });

    it('says so when the list cannot be loaded', async () => {
        renderApp({
            path: '/notifications',
            session: signedIn(),
            script: (api) => api.on(notificationRoutes.listNotifications, problem(500, 'internal')),
        });
        expect(await screen.findByText('Notifications could not be loaded. They come back on their own.')).toBeTruthy();
    });

    it('lets someone who may only read follow rows without marking them', async () => {
        const app = renderApp({
            path: '/notifications',
            session: signedIn(['notification.read']),
            script: scriptInbox([JOINED, OFFLINE]),
        });
        await app.user.click(await screen.findByText(/is offline since/));
        expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
        expect(app.api.callsTo(notificationRoutes.markNotificationsSeen)).toEqual([]);
    });

    it('does not exist for someone who may not read notifications', async () => {
        const app = renderApp({ path: '/notifications', session: session({ permissions: ['engine.read'] }) });
        expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
        expect(screen.queryByRole('heading', { name: 'Notifications', level: 1 })).toBeNull();
        expect(app.api.callsTo(notificationRoutes.listNotifications)).toEqual([]);
    });
});
