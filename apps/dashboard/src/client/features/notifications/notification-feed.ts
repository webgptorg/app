import { m } from '../../../paraglide/messages';
import type { NotificationView } from '../../../shared/api/notification-routes';
import type { RenderContext } from '../../../shared/notifications/notification-kind';
import { anyKind, parseVariant } from '../../../shared/notifications/registry';
import { itemOf, placeOf, sentence, targetOf } from './bell-entries';
import type { BellTarget } from './bell-entries';
import { notificationLook } from './kind-presentation';
import type { NotificationLook } from './kind-presentation';

export type FeedFilter = 'all' | 'unread';

/** The line around the project's label, so the label can show as the project's chip; `project` null: no label in it. */
export interface FeedLine {
    readonly before: string;
    readonly project: string | null;
    readonly after: string;
}

export interface FeedEntry {
    readonly id: string;
    readonly line: FeedLine;
    /** The whole line as text, for tests and the accessible name. */
    readonly text: string;
    readonly look: NotificationLook;
    readonly unseen: boolean;
    /** When it last changed; what the list is ordered and grouped by. */
    readonly at: number;
    /** How long an outage lasted, or that it goes on. */
    readonly outage: string | null;
    readonly target: BellTarget;
}

export interface FeedDay {
    /** The local date, `YYYY-MM-DD`. */
    readonly key: string;
    readonly label: string;
    readonly entries: readonly FeedEntry[];
}

function splitLine(text: string, label: string | null): FeedLine {
    const at = label === null || label === '' ? -1 : text.indexOf(label);
    if (label === null || at === -1) {
        return { before: text, project: null, after: '' };
    }
    return { before: text.slice(0, at), project: label, after: text.slice(at + label.length) };
}

function outageOf(row: NotificationView, context: RenderContext, now: number): string | null {
    if (row.kind !== 'project-status') {
        return null;
    }
    const { locale } = context;
    const variant = parseVariant(row.kind, row.variant);
    if (variant === 'offline') {
        return m.notification_outage_ongoing({ duration: context.duration(now - row.openedAt) }, { locale });
    }
    if (variant === 'back-online') {
        return m.notification_outage_lasted({ duration: context.duration(row.updatedAt - row.openedAt) }, { locale });
    }
    return null;
}

function dayKey(date: Date): string {
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('-');
}

/** "Today", "Yesterday", else the weekday and date, with the year only when it is not this one. */
function dayLabel(date: Date, today: Date, locale: 'en' | 'cs'): string {
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (dayKey(date) === dayKey(today)) return m.notification_day_today({}, { locale });
    if (dayKey(date) === dayKey(yesterday)) return m.notification_day_yesterday({}, { locale });
    return new Intl.DateTimeFormat(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
    }).format(date);
}

/**
 * The notifications page's list: one entry per open notification, newest first, grouped by the local day it last
 * changed. Unlike the bell, engine counts stay one row per kind, so each keeps its own tone and its own "seen".
 */
export function notificationFeed(
    rows: readonly NotificationView[],
    options: {
        readonly orgName: string | null;
        readonly context: RenderContext;
        readonly now: number;
        readonly filter: FeedFilter;
    },
): FeedDay[] {
    const { context, now } = options;
    const today = new Date(now);
    const days = new Map<string, { label: string; entries: FeedEntry[] }>();
    const shown = rows
        .filter((row) => options.filter === 'all' || !row.seen)
        .toSorted((a, b) => b.updatedAt - a.updatedAt);
    for (const row of shown) {
        const text = sentence(
            anyKind(row.kind).copy.line(itemOf(row), placeOf(row, options.orgName), context),
            context.locale,
        );
        const date = new Date(row.updatedAt);
        const key = dayKey(date);
        const day = days.get(key) ?? { label: dayLabel(date, today, context.locale), entries: [] };
        day.entries.push({
            id: row.id,
            line: splitLine(text, row.project?.label ?? null),
            text,
            look: notificationLook(row.kind, parseVariant(row.kind, row.variant)),
            unseen: !row.seen,
            at: row.updatedAt,
            outage: outageOf(row, context, now),
            target: targetOf(row),
        });
        days.set(key, day);
    }
    return [...days].map(([key, day]) => ({ key, label: day.label, entries: day.entries }));
}
