/** A realistic mix of open notifications as `GET /api/notifications` answers, relative to `now`. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

interface Project {
    readonly engineId: string;
    readonly label: string;
    readonly hostname: string;
}

function project(engineId: string, label: string): Project {
    return { engineId, label, hostname: `${engineId}.engines.ptbk.test` };
}

const MARKETING = project('mmmmmmmmmmmmmmmmmmmmmmmmmm', 'Marketing site');
const SALES = project('ssssssssssssssssssssssssss', 'Sales bot');
const SUPPORT = project('dddddddddddddddddddddddddd', 'Support desk');

/** Today's local midnight minus `days`, plus `hours` and `minutes`. */
function localDay(now: number, days: number, hours: number, minutes = 0): number {
    const date = new Date(now);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days, hours, minutes).getTime();
}

export function sampleNotifications(now: number) {
    const rows = [
        {
            kind: 'agent-waiting',
            variant: null,
            count: 2,
            openedAt: now - 30 * MINUTE,
            updatedAt: now - 12 * MINUTE,
            seen: false,
            project: MARKETING,
        },
        {
            kind: 'project-status',
            variant: 'offline',
            count: 1,
            openedAt: now - 125 * MINUTE,
            updatedAt: now - 115 * MINUTE,
            seen: false,
            project: SALES,
        },
        {
            kind: 'join-request',
            variant: null,
            count: 1,
            openedAt: now - 3 * HOUR,
            updatedAt: now - 3 * HOUR,
            seen: false,
            project: MARKETING,
        },
        {
            kind: 'task-failed',
            variant: null,
            count: 1,
            openedAt: now - 5 * HOUR,
            updatedAt: now - 5 * HOUR,
            seen: true,
            project: SUPPORT,
        },
        {
            kind: 'project-status',
            variant: 'back-online',
            count: 1,
            openedAt: localDay(now, 1, 16, 35),
            updatedAt: localDay(now, 1, 18, 40),
            seen: true,
            project: SUPPORT,
        },
        {
            kind: 'update-waiting',
            variant: null,
            count: 1,
            openedAt: localDay(now, 1, 9, 15),
            updatedAt: localDay(now, 1, 9, 15),
            seen: false,
            project: SALES,
        },
        {
            kind: 'people-change',
            variant: 'joined',
            count: 2,
            openedAt: localDay(now, 3, 14, 2),
            updatedAt: localDay(now, 3, 15, 20),
            seen: true,
            project: null,
        },
        {
            kind: 'plan-limit',
            variant: 'agents',
            count: 1,
            openedAt: localDay(now, 4, 11, 0),
            updatedAt: localDay(now, 4, 11, 0),
            seen: true,
            project: null,
        },
        {
            kind: 'tool-sign-in',
            variant: null,
            count: 1,
            openedAt: localDay(now, 5, 8, 30),
            updatedAt: localDay(now, 5, 8, 30),
            seen: true,
            project: MARKETING,
        },
        {
            kind: 'project-status',
            variant: 'online',
            count: 1,
            openedAt: localDay(now, 6, 10, 5),
            updatedAt: localDay(now, 6, 10, 5),
            seen: true,
            project: SUPPORT,
        },
    ];
    return rows
        .filter((row) => row.updatedAt <= now)
        .map((row, index) => ({ id: `nnnnnnnnnnnnnnnnnnnnnnnn${String.fromCharCode(97 + index)}a`, ...row }));
}

/** Answers the list with `rows` and marks seen in place, as the server would. */
export function notificationsAnswer(rows: ReturnType<typeof sampleNotifications>) {
    return { notifications: rows, otherOrgsWithUnseen: [] };
}
