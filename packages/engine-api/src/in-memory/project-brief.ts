import type { ProjectBriefResponse } from '../capabilities/project-brief';
import { Timestamp } from '../common';
import { fail, notFound, ok } from './kit';
import type { Handlers } from './kit';
import type { InMemoryState } from './state';
import { USER, appendMessage, chatter, createThread, join, touch } from './threads';

export function setProjectBrief(state: InMemoryState, next: ProjectBriefResponse): void {
    if (next.brief !== null) state.projectBriefHistory.set(next.brief.at, next.brief);
    state.projectBrief = next;
}

export const PROJECT_BRIEF_HANDLERS: Pick<Handlers, 'getProjectBrief' | 'refreshProjectBrief' | 'discussProjectBrief'> =
    {
        getProjectBrief: (_, ctx) => ok(ctx.state.projectBrief),
        refreshProjectBrief: (_, ctx) => {
            // Like the real engine, the refresh coalesces while the old brief stays readable. The controller finishes it.
            ctx.state.projectBrief = { ...ctx.state.projectBrief, generating: true };
            return ok({ accepted: true });
        },
        discussProjectBrief: ({ body }, ctx) => {
            if (!ctx.permissions.has('chats.read')) return fail('forbidden', { requiredPermission: 'chats.read' });
            if (!ctx.permissions.has('chats.write')) return fail('forbidden', { requiredPermission: 'chats.write' });
            const brief = ctx.state.projectBriefHistory.get(body.at);
            if (brief === undefined) return notFound('project brief');
            const agent = chatter(ctx);
            if (agent.kind === 'problem') return notFound('Chatter');
            const record = createThread(ctx, { title: 'Project brief discussion', requiresSettingsManage: true });
            join(ctx, record, USER);
            const originalTime = Timestamp.parse(new Date(brief.at).toISOString());
            appendMessage({ ...ctx, now: () => originalTime }, record, {
                author: { kind: 'agent', key: agent.data.id },
                content: brief.text,
                status: 'completed',
            });
            touch(ctx, record);
            return ok({ chatId: record.id });
        },
    };
