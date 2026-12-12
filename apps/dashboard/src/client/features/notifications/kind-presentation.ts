import type { StatusTone } from '@ptbk/ui';
import {
    Bot,
    CircleArrowUp,
    CloudCheck,
    CloudOff,
    Gauge,
    Inbox,
    KeyRound,
    Trash2,
    TriangleAlert,
    UserCheck,
    UserCog,
    UserPlus,
    UsersRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { m } from '../../../paraglide/messages';
import type { NotificationKind } from '../../../shared/notifications/registry';

/** How loud a notification is: something broke, something waits for someone, good news, or news. */
export type NotificationTone = Extract<StatusTone, 'danger' | 'warning' | 'success' | 'neutral'>;

export interface NotificationLook {
    readonly tone: NotificationTone;
    readonly icon: LucideIcon;
}

export type NotificationTopic = 'project-status' | 'people' | 'billing' | 'inside';

interface KindPresentation {
    readonly topic: NotificationTopic;
    /** One line under the kind's label in the settings. */
    readonly description: () => string;
    /** By the row's parsed variant; null is a merged row whose variants differed, or a kind without any. */
    readonly look: (variant: string | null) => NotificationLook;
}

const WAITING = 'warning';

/**
 * The SPA's side of each kind, beside the registry's copy: a `Record` over every kind, so a kind added to the registry
 * without its tone, icon, topic and description does not compile.
 */
export const KIND_PRESENTATION: Readonly<Record<NotificationKind, KindPresentation>> = {
    'project-status': {
        topic: 'project-status',
        description: () => m.notification_project_status_description(),
        look: (variant) =>
            variant === 'offline' ? { tone: 'danger', icon: CloudOff } : { tone: 'success', icon: CloudCheck },
    },
    'update-waiting': {
        topic: 'project-status',
        description: () => m.notification_update_waiting_description(),
        look: () => ({ tone: WAITING, icon: CircleArrowUp }),
    },
    'join-request': {
        topic: 'people',
        description: () => m.notification_join_request_description(),
        look: () => ({ tone: WAITING, icon: UserPlus }),
    },
    'people-change': {
        topic: 'people',
        description: () => m.notification_people_change_description(),
        look: (variant) => {
            if (variant === 'role') return { tone: 'neutral', icon: UserCog };
            if (variant === 'added') return { tone: 'neutral', icon: UserCheck };
            return { tone: 'neutral', icon: UsersRound };
        },
    },
    'plan-limit': {
        topic: 'billing',
        description: () => m.notification_plan_limit_description(),
        look: () => ({ tone: 'danger', icon: Gauge }),
    },
    'project-removed': {
        topic: 'project-status',
        description: () => m.notification_project_removed_description(),
        look: () => ({ tone: 'neutral', icon: Trash2 }),
    },
    'agent-waiting': {
        topic: 'inside',
        description: () => m.notification_agent_waiting_description(),
        look: () => ({ tone: WAITING, icon: Bot }),
    },
    'task-failed': {
        topic: 'inside',
        description: () => m.notification_task_failed_description(),
        look: () => ({ tone: WAITING, icon: TriangleAlert }),
    },
    'tool-sign-in': {
        topic: 'inside',
        description: () => m.notification_tool_sign_in_description(),
        look: () => ({ tone: WAITING, icon: KeyRound }),
    },
};

/** The bell's one line for a project's engine counts of different kinds ("3 things need you in …"). */
export const PROJECT_COUNTS_LOOK: NotificationLook = { tone: WAITING, icon: Inbox };

/** The settings' groups, in order. */
export const NOTIFICATION_TOPICS: readonly { readonly id: NotificationTopic; readonly title: () => string }[] = [
    { id: 'project-status', title: () => m.notification_topic_project_status() },
    { id: 'people', title: () => m.notification_topic_people() },
    { id: 'billing', title: () => m.notification_topic_billing() },
    { id: 'inside', title: () => m.notification_topic_inside() },
];

export function notificationLook(kind: NotificationKind, variant: string | null): NotificationLook {
    return KIND_PRESENTATION[kind].look(variant);
}
