import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { notificationRoutes } from '../../../shared/api/notification-routes';
import type { NotificationPreferenceView } from '../../../shared/api/notification-routes';
import { apiRoutes } from '../../../shared/api/routes';
import { expectNoAxeViolations } from '../../testing/axe';
import { NOTIFICATION_PERMISSIONS, notificationPreference, session } from '../../testing/fixtures';
import { renderApp } from '../../testing/render-app';
import type { ScriptedApi } from '../../testing/scripted-api';
import { ok, problem } from '../../testing/scripted-api';

const PREFERENCES: NotificationPreferenceView[] = [
    // Out of order on purpose: the panel lists kinds by topic, in the registry's order.
    notificationPreference('agent-waiting', 'email'),
    notificationPreference('project-status', 'in-app', 'email'),
    notificationPreference('update-waiting', 'in-app'),
    notificationPreference('join-request', 'email'),
    notificationPreference('people-change', 'in-app'),
    notificationPreference('plan-limit', 'email'),
    notificationPreference('task-failed', 'email'),
    notificationPreference('tool-sign-in', 'off', 'email'),
];

function script(api: ScriptedApi) {
    api.on(apiRoutes.listPasskeys, ok({ passkeys: [] }));
    api.on(apiRoutes.listSessions, ok({ sessions: [] }));
    api.on(notificationRoutes.listNotifications, ok({ notifications: [], otherOrgsWithUnseen: [] }));
    api.on(notificationRoutes.listNotificationPreferences, ok({ preferences: PREFERENCES }));
}

function panel() {
    return within(screen.getByRole('dialog', { name: 'Notification settings' }));
}

const SIGNED_IN = session({ permissions: [...NOTIFICATION_PERMISSIONS] });

describe('notification settings panel', () => {
    it('opens from its deep link, grouped by topic, with each choice and the role default marked', async () => {
        const app = renderApp({ path: '/notifications?settings=1', session: SIGNED_IN, script });
        const offline = await screen.findByRole('radiogroup', { name: 'Project offline and back online' });
        expect(within(offline).getByRole('radio', { name: 'In app' })).toHaveProperty('checked', true);
        expect(within(offline).getByRole('radio', { name: 'Email (default)' })).toHaveProperty('checked', false);
        expect(offline.getAttribute('aria-describedby')).not.toBeNull();
        expect(offline.parentElement?.textContent).toContain('Default: Email');
        expect(
            panel()
                .getAllByRole('heading', { level: 3 })
                .map((heading) => heading.textContent),
        ).toEqual(['Project status', 'People and access', 'Billing', 'Inside projects']);
        const people = within(panel().getByRole('region', { name: 'People and access' }));
        expect(people.getAllByRole('radiogroup').map((group) => group.getAttribute('aria-labelledby'))).toHaveLength(2);
        expect(panel().getAllByRole('radiogroup')).toHaveLength(8);
        expect(
            panel().getByText(
                "Emails about signing in, recovery and invitations always arrive and can't be turned off.",
            ),
        ).toBeTruthy();
        await expectNoAxeViolations(app.container);
    });

    it('opens from the page header and closes into the page without it', async () => {
        const app = renderApp({ path: '/notifications', session: SIGNED_IN, script });
        await app.user.click(await screen.findByRole('button', { name: 'Settings' }));
        expect(await panel().findByRole('radiogroup', { name: 'Update waiting' })).toBeTruthy();
        expect(app.history.location.search).toBe('?settings=1');
        await app.user.click(panel().getByRole('button', { name: 'Close' }));
        await waitFor(() => {
            expect(app.history.location.search).toBe('');
        });
        expect(screen.queryByRole('dialog', { name: 'Notification settings' })).toBeNull();
    });

    it('takes an old email link to /account#notifications to the panel', async () => {
        const app = renderApp({ path: '/account#notifications', session: SIGNED_IN, script });
        expect(await screen.findByRole('radiogroup', { name: 'Update waiting' })).toBeTruthy();
        expect(app.history.location.pathname).toBe('/notifications');
        expect(app.history.location.search).toBe('?settings=1');
    });

    it('is one row in Account settings that opens the panel', async () => {
        const app = renderApp({ path: '/account', session: SIGNED_IN, script });
        const row = within(await screen.findByRole('region', { name: 'Notification settings' }));
        await app.user.click(row.getByRole('link', { name: 'Manage' }));
        expect(await screen.findByRole('radiogroup', { name: 'Update waiting' })).toBeTruthy();
        expect(app.history.location.pathname).toBe('/notifications');
    });

    it('saves a change and says so', async () => {
        const app = renderApp({
            path: '/notifications?settings=1',
            session: SIGNED_IN,
            script: (api) => {
                script(api);
                api.on(notificationRoutes.setNotificationPreference, (input) =>
                    ok({
                        preferences: PREFERENCES.map((preference) =>
                            preference.kind === input.params.kind
                                ? { ...preference, channel: input.body.channel }
                                : preference,
                        ),
                    }),
                );
            },
        });
        const update = await screen.findByRole('radiogroup', { name: 'Update waiting' });
        await app.user.click(within(update).getByText('Off'));
        expect(await screen.findByText('"Update waiting" saved.')).toBeTruthy();
        expect(app.api.callsTo(notificationRoutes.setNotificationPreference)).toEqual([
            { params: { kind: 'update-waiting' }, body: { channel: 'off' } },
        ]);
        expect(within(update).getByRole('radio', { name: 'Off' })).toHaveProperty('checked', true);
    });

    it('says what could not be saved and keeps the choice', async () => {
        const app = renderApp({
            path: '/notifications?settings=1',
            session: SIGNED_IN,
            script: (api) => {
                script(api);
                api.on(notificationRoutes.setNotificationPreference, problem(500, 'internal'));
            },
        });
        const update = await screen.findByRole('radiogroup', { name: 'Update waiting' });
        await app.user.click(within(update).getByText('Off'));
        expect(await screen.findByText('"Update waiting" could not be saved.')).toBeTruthy();
        expect(within(update).getByRole('radio', { name: 'In app (default)' })).toHaveProperty('checked', true);
    });

    it('shows the choices without letting someone change them who may not', async () => {
        renderApp({
            path: '/notifications?settings=1',
            session: session({ permissions: ['notification.read'] }),
            script,
        });
        const update = await screen.findByRole('radiogroup', { name: 'Update waiting' });
        expect(within(update).getByRole('radio', { name: 'Off' })).toHaveProperty('disabled', true);
    });

    it('is not there without the permission', async () => {
        const app = renderApp({ path: '/account', session: session(), script });
        await screen.findByRole('heading', { name: 'Account', level: 1 });
        expect(screen.queryByRole('region', { name: 'Notification settings' })).toBeNull();
        expect(app.api.callsTo(notificationRoutes.listNotificationPreferences)).toEqual([]);
    });
});
