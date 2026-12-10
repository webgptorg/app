import { z } from 'zod';

import { ChatId } from '../common';
import { defineRoute } from '../route';
import { toTolerant } from '../tolerant';
import { KNOWN_CAPABILITIES } from './capability';

// Keep the original offset: the engine uses the exact timestamp to identify the brief that was shown.
const ProjectBriefTimestamp = z.iso.datetime({ offset: true });
export const ProjectBrief = z.strictObject({
    text: z.string().min(1).max(262_144),
    at: ProjectBriefTimestamp,
});
export type ProjectBrief = z.infer<typeof ProjectBrief>;

export const ProjectBriefResponse = z.strictObject({
    brief: ProjectBrief.nullable(),
    generating: z.boolean(),
});
export type ProjectBriefResponse = z.infer<typeof ProjectBriefResponse>;

export const RefreshProjectBriefResponse = z.strictObject({ accepted: z.literal(true) });
export const DiscussProjectBriefBody = z.strictObject({ at: ProjectBriefTimestamp });
export const DiscussProjectBriefResponse = z.strictObject({ chatId: ChatId });

/** The project-wide brief seen in the CLI too. It is not part of public engine metadata or the activity feed. */
export const PROJECT_BRIEF_ROUTES = {
    getProjectBrief: defineRoute({
        id: 'getProjectBrief',
        method: 'GET',
        path: '/project-brief',
        summary: 'Read Chatter’s latest project brief and whether one is being generated',
        permission: 'settings.manage',
        capability: KNOWN_CAPABILITIES.projectBrief,
        responses: {
            200: { kind: 'json', schema: ProjectBriefResponse, read: toTolerant(ProjectBriefResponse) },
        },
    }),
    refreshProjectBrief: defineRoute({
        id: 'refreshProjectBrief',
        method: 'POST',
        path: '/project-brief/refresh',
        summary: 'Request another brief through the same scheduler as the CLI',
        permission: 'settings.manage',
        capability: KNOWN_CAPABILITIES.projectBrief,
        responses: {
            200: {
                kind: 'json',
                schema: RefreshProjectBriefResponse,
                read: toTolerant(RefreshProjectBriefResponse),
            },
        },
    }),
    discussProjectBrief: defineRoute({
        id: 'discussProjectBrief',
        method: 'POST',
        path: '/project-brief/discuss',
        summary: 'Continue the brief shown, in a Chatter chat',
        description:
            'Also requires chats.read and chats.write. The original timestamp identifies exactly the brief being discussed.',
        permission: 'settings.manage',
        capability: KNOWN_CAPABILITIES.projectBrief,
        body: { kind: 'json', schema: DiscussProjectBriefBody },
        responses: {
            200: {
                kind: 'json',
                schema: DiscussProjectBriefResponse,
                read: toTolerant(DiscussProjectBriefResponse),
            },
        },
        problems: ['not-found'],
    }),
} as const;
