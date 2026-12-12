import { m } from '../../../paraglide/messages';
import {
    DAY_MS,
    definePlatformKind,
    projectLabel,
    UNSEEN_EMAIL_DELAY_MS,
    type NotificationItem,
    type NotificationPlace,
    type RenderContext,
} from '../notification-kind';

/** A project was removed (ADR 0028): by someone in the dashboard, or from its own server with `ptbk unlink`. */
export type ProjectRemovedEvent = { readonly kind: 'removed' } | { readonly kind: 'unlinked' };

type Variant = ProjectRemovedEvent['kind'];

/**
 * Who removed it is not kept on the row: the place names them, read from the audit log when the line is shown, so a
 * row holds no person and an unknown remover reads as a plain removal.
 */
function line(item: NotificationItem<Variant>, place: NotificationPlace, { locale }: RenderContext): string {
    const project = projectLabel(place);
    const person = place.project?.removedBy ?? null;
    if (item.variant === 'unlinked') {
        return m.notification_project_unlinked_line({ project }, { locale });
    }
    return person === null
        ? m.notification_project_removed_line({ project }, { locale })
        : m.notification_project_removed_by_line({ project, person }, { locale });
}

/**
 * Told to the org's owners and admins and the team's admins, the people who could have removed it, so a removal by a
 * hijacked account or a stolen engine key does not go unnoticed. Its rows outlive the project they are about.
 */
export const projectRemovedKind = definePlatformKind<'project-removed', ProjectRemovedEvent, Variant>({
    id: 'project-removed',
    source: 'platform',
    reach: 'viewers',
    variants: ['removed', 'unlinked'],
    defaults: { 'org-owner': 'email', 'org-admin': 'email', 'team-admin': 'email', member: 'in-app' },
    outlivesProject: true,
    timing: {
        emailDelayMs: () => UNSEEN_EMAIL_DELAY_MS,
        hourlyCap: false,
        closesWhenSeen: () => true,
        lifetimeMs: 30 * DAY_MS,
    },
    audience: () => ({ kind: 'project-admins' }),
    reduce: (_row, event, now) => ({ op: 'put', count: 1, variant: event.kind, openedAt: now, rearm: true }),
    copy: {
        label: () => m.notification_project_removed_label(),
        line,
        subject: line,
        detail: (_item, _place, { locale }) => m.notification_project_removed_detail({}, { locale }),
        link: () => ({ to: 'project-page' }),
    },
});
