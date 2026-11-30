import { describe, expect, it } from 'vitest';

import type { NotificationView } from '../../../shared/api/notification-routes';
import { NOTIFICATION_KIND_IDS, NOTIFICATION_KINDS } from '../../../shared/notifications/registry';
import { notificationView } from '../../testing/fixtures';
import { bellRenderContext } from './bell-entries';
import { KIND_PRESENTATION, notificationLook } from './kind-presentation';
import { notificationFeed } from './notification-feed';
import type { FeedFilter } from './notification-feed';

// Local times, so the days hold in whatever zone the tests run.
const NOW = new Date(2026, 9, 20, 12, 0).getTime();
const MINUTE = 60_000;

function id(n: number): string {
    return `aaaaaaaaaaaaaaaaaaaaaaaa${String.fromCharCode(97 + n)}a`;
}

const OFFLINE = notificationView({ id: id(0), openedAt: NOW - 125 * MINUTE, updatedAt: NOW - 115 * MINUTE });
const BACK = notificationView({
    id: id(1),
    variant: 'back-online',
    openedAt: new Date(2026, 9, 19, 17, 0).getTime(),
    updatedAt: new Date(2026, 9, 19, 19, 5).getTime(),
    seen: true,
});
const AGENTS = notificationView({
    id: id(2),
    kind: 'agent-waiting',
    variant: null,
    count: 2,
    openedAt: NOW - 20 * MINUTE,
    updatedAt: NOW - 12 * MINUTE,
});
const JOINED = notificationView({
    id: id(3),
    kind: 'people-change',
    variant: 'joined',
    project: null,
    openedAt: new Date(2026, 9, 14, 9, 30).getTime(),
    updatedAt: new Date(2026, 9, 14, 9, 30).getTime(),
    seen: true,
});
const LAST_YEAR = notificationView({
    id: id(4),
    kind: 'plan-limit',
    variant: 'members',
    project: null,
    openedAt: new Date(2025, 11, 30, 9, 0).getTime(),
    updatedAt: new Date(2025, 11, 30, 9, 0).getTime(),
});

function feed(rows: readonly NotificationView[], filter: FeedFilter = 'all', locale: 'en' | 'cs' = 'en') {
    return notificationFeed(rows, { orgName: 'Acme', context: bellRenderContext(locale, NOW), now: NOW, filter });
}

describe('notification feed', () => {
    it('groups by the local day of the last change, newest first: today, yesterday, then dates', () => {
        const days = feed([JOINED, OFFLINE, LAST_YEAR, BACK, AGENTS]);
        expect(days.map((day) => day.label)).toEqual([
            'Today',
            'Yesterday',
            'Wednesday, October 14',
            'Tuesday, December 30, 2025',
        ]);
        expect(days.map((day) => day.entries.map((entry) => entry.id))).toEqual([
            [AGENTS.id, OFFLINE.id],
            [BACK.id],
            [JOINED.id],
            [LAST_YEAR.id],
        ]);
        expect(days[0]?.key).toBe('2026-10-20');
    });

    it('names days in Czech', () => {
        expect(feed([OFFLINE, BACK, JOINED], 'all', 'cs').map((day) => day.label)).toEqual([
            'Dnes',
            'Včera',
            'středa 14. října',
        ]);
    });

    it('splits the line around the project so it can show as its chip', () => {
        const [today] = feed([AGENTS, JOINED]);
        expect(today?.entries[0]?.line).toEqual({
            before: '2 agents are waiting for you in ',
            project: 'Sales bot',
            after: '',
        });
        const joined = feed([JOINED])[0]?.entries[0];
        expect(joined?.line).toEqual({ before: 'Someone new joined Acme', project: null, after: '' });
        expect(joined?.text).toBe('Someone new joined Acme');
    });

    it('says how long an outage has lasted, or that it goes on', () => {
        const [today, yesterday] = feed([OFFLINE, BACK, AGENTS]);
        expect(today?.entries.map((entry) => entry.outage)).toEqual([null, 'Ongoing for 2 h 5 min']);
        expect(yesterday?.entries[0]?.outage).toBe('Offline for 2 h 5 min');
        expect(feed([OFFLINE], 'all', 'cs')[0]?.entries[0]?.outage).toBe('Trvá 2 h 5 min');
    });

    it('shows only what is unseen under Unread', () => {
        const days = feed([OFFLINE, BACK, AGENTS, JOINED, LAST_YEAR], 'unread');
        expect(days.flatMap((day) => day.entries.map((entry) => entry.id))).toEqual([
            AGENTS.id,
            OFFLINE.id,
            LAST_YEAR.id,
        ]);
        expect(days.every((day) => day.entries.every((entry) => entry.unseen))).toBe(true);
        expect(feed([BACK, JOINED], 'unread')).toEqual([]);
    });

    it('keeps the links of the bell: a dashboard page, the project page, or the project itself', () => {
        const [today, , older] = feed([OFFLINE, AGENTS, BACK, JOINED]);
        expect(today?.entries.map((entry) => entry.target.to)).toEqual(['project', 'engine-page']);
        expect(older?.entries[0]?.target).toEqual({ to: 'dashboard', path: '/people' });
    });
});

describe('notification tones', () => {
    it('are loud only for what broke, warm for what waits, green for good news', () => {
        expect(notificationLook('project-status', 'offline').tone).toBe('danger');
        expect(notificationLook('plan-limit', 'members').tone).toBe('danger');
        expect(notificationLook('plan-limit', null).tone).toBe('danger');
        expect(notificationLook('project-status', 'back-online').tone).toBe('success');
        expect(notificationLook('project-status', 'online').tone).toBe('success');
        for (const kind of [
            'join-request',
            'update-waiting',
            'agent-waiting',
            'task-failed',
            'tool-sign-in',
        ] as const) {
            expect(notificationLook(kind, null).tone).toBe('warning');
        }
        for (const variant of ['joined', 'role', 'added', null]) {
            expect(notificationLook('people-change', variant).tone).toBe('neutral');
        }
    });

    it('cover every kind and variant with a topic, a description and an icon', () => {
        for (const kind of NOTIFICATION_KIND_IDS) {
            const presentation = KIND_PRESENTATION[kind];
            expect(presentation.description()).not.toBe('');
            const variants: readonly (string | null)[] = [...NOTIFICATION_KINDS[kind].variants, null];
            for (const variant of variants) {
                expect(notificationLook(kind, variant).icon).toBeTruthy();
            }
        }
    });
});
