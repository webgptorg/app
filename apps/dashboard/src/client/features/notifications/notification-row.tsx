import { EntityChip, RelativeTime, STATUS_TINT_CLASSES, useUiMessages } from '@ptbk/ui';
import type { ReactNode } from 'react';

import { m } from '../../../paraglide/messages';
import { Link } from '../../core/link';
import type { BellTarget, FeedLine } from './bell-entries';
import type { NotificationLook } from './kind-presentation';

export interface NotificationRowEntry {
    readonly line: FeedLine;
    readonly look: NotificationLook;
    readonly unseen: boolean;
    readonly at: number;
    readonly outage?: string | null;
    readonly target: BellTarget;
}

const ROW =
    'flex items-start text-text no-underline hover:bg-hover motion-safe:transition-colors motion-safe:duration-(--motion-state)';

const SIZES = {
    page: { row: 'gap-3 rounded-surface px-3 py-2.5', icon: 'size-8', glyph: 'size-4', text: 'pt-1.5', dot: 'mt-3' },
    compact: { row: 'gap-2.5 rounded-small px-3 py-2', icon: 'size-6', glyph: 'size-3.5', text: 'pt-0.5', dot: 'mt-2' },
} as const;

/**
 * One notification as a link: its tone icon, the line with the project as a chip, and when it last changed. The page
 * shows the time at the end of the row on wide screens; the bell (`compact`) and phones put it under the line.
 */
export function NotificationRow(props: {
    readonly entry: NotificationRowEntry;
    readonly now: number;
    readonly onFollow: () => void;
    readonly compact?: boolean;
}) {
    const { entry } = props;
    const compact = props.compact === true;
    const size = SIZES[compact ? 'compact' : 'page'];
    const Icon = entry.look.icon;
    const time = (
        <RelativeTime
            value={new Date(entry.at)}
            now={new Date(props.now)}
            className="text-xs whitespace-nowrap text-text-muted tabular-nums"
        />
    );
    const outage = entry.outage ?? null;
    const body = (
        <>
            <span
                aria-hidden="true"
                className={`flex shrink-0 items-center justify-center rounded-pill bg-[color-mix(in_oklab,var(--tint)_12%,transparent)] text-(--tint) ${size.icon} ${STATUS_TINT_CLASSES[entry.look.tone]}`}
            >
                <Icon className={size.glyph} />
            </span>
            <span className={`flex min-w-0 flex-1 flex-col gap-0.5 ${size.text}`}>
                <span className={`text-sm ${entry.unseen ? 'font-medium text-text' : 'text-text-muted'}`}>
                    {entry.unseen ? <span className="sr-only">{`${m.notification_unread_marker()}: `}</span> : null}
                    {entry.line.before}
                    {entry.line.project === null ? null : <EntityChip label={entry.line.project} interactive={false} />}
                    {entry.line.after}
                </span>
                <span
                    className={`flex flex-wrap items-center gap-x-1.5 text-xs text-text-muted tabular-nums ${compact ? '' : 'sm:contents'}`}
                >
                    <span className={compact ? undefined : 'sm:hidden'}>{time}</span>
                    {outage === null ? null : (
                        <>
                            <span aria-hidden="true" className={compact ? undefined : 'sm:hidden'}>
                                ·
                            </span>
                            <span className={compact ? undefined : 'sm:block'}>{outage}</span>
                        </>
                    )}
                </span>
            </span>
            {compact ? null : <span className="hidden shrink-0 pt-1.5 sm:block">{time}</span>}
            <span
                aria-hidden="true"
                className={`size-2 shrink-0 rounded-pill ${size.dot} ${entry.unseen ? 'bg-(--status-info)' : 'bg-transparent'}`}
            />
        </>
    );
    return <li>{rowLink(entry.target, `${ROW} ${size.row}`, props.onFollow, body)}</li>;
}

function rowLink(target: BellTarget, className: string, onFollow: () => void, body: ReactNode) {
    switch (target.to) {
        case 'project':
            return <ProjectLink href={target.href} className={className} onFollow={onFollow} body={body} />;
        case 'engine-page':
            return (
                <Link
                    to="/engines/$engineId"
                    params={{ engineId: target.engineId }}
                    variant="standalone"
                    onClick={onFollow}
                    className={className}
                >
                    {body}
                </Link>
            );
        case 'dashboard':
            return (
                <Link to={target.path} variant="standalone" onClick={onFollow} className={className}>
                    {body}
                </Link>
            );
    }
}

function ProjectLink(props: {
    readonly href: string;
    readonly className: string;
    readonly onFollow: () => void;
    readonly body: ReactNode;
}) {
    const ui = useUiMessages();
    return (
        // The project's registered hostname only, as a top-level tab without opener or referrer.
        <a
            href={props.href}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            onClick={props.onFollow}
            className={props.className}
        >
            {props.body}
            <span className="sr-only">{` ${ui.opensInNewTab()}`}</span>
        </a>
    );
}
