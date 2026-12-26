import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { createFileRoute, redirect } from '@tanstack/react-router';

import {
    EXTERNAL_ACTIVITY_REQUIREMENT,
    externalActivityQueryOptions,
    HOME_EXTERNAL_ACTIVITY,
} from '../features/external-activity/external-activity-queries';
import { loadAccess } from '../app/registry/engine-access';
import { isAllowed } from '../app/registry/visibility';
import { HomeSearch } from '../features/home/activity/activity-areas';
import { activityFeedQueryOptions } from '../features/home/activity/activity-queries';
import { homeVariant } from '../features/home/home-variant';
import { PROJECT_BRIEF_REQUIREMENT, projectBriefQueryOptions } from '../features/home/project-brief-queries';
import { ONBOARDING_REQUIREMENT } from '../features/onboarding/onboarding-feature';
import { onboardingQueryOptions } from '../features/onboarding/onboarding-queries';
import { HOME_CHATS, HomePage, loadActivityFeed, loadHomeContent } from '../features/home/home-page';
import { AGENT_LOOK_PARAMS } from '../features/home/agent-look-params';
import { agentListQueryOptions } from '../features/agents/agents-queries';
import { chatListQueryOptions } from '../features/chat/chat-queries';
import { knownPermissions } from '../features/session/permissions';
import { HOME_TASK_LIMIT } from '../features/home/use-home-tasks';
import { runListQueryOptions } from '../features/runs/runs-queries';
import { securityOverviewQueryOptions } from '../features/security/security-queries';
import { taskListQueryOptions } from '../features/tasks/tasks-queries';
import {
    accessRequestListQueryOptions,
    inviteListQueryOptions,
    memberListQueryOptions,
} from '../features/members/members-queries';
import { openHelpRequestsQueryOptions, WATCH_REQUIREMENT } from '../features/browser/browser-queries';
import { walletQueryOptions } from '../features/wallet/wallet-queries';
import { meQueryOptions } from '../features/session/session-queries';

/** Under the router's PENDING_DELAY_MS, so a slow engine gets Home's skeletons rather than the pending screen first. */
const SECTIONS_WAIT_MS = 250;

export const Route = createFileRoute('/')({
    validateSearch: HomeSearch,
    // A new engine opens on its setup, once: after "Skip for now" (`deferred`) home only offers it.
    beforeLoad: async ({ context }) => {
        if (!isAllowed(ONBOARDING_REQUIREMENT, await loadAccess(context))) return;
        const state = await context.queryClient.query(onboardingQueryOptions(context.engineApi)).catch(() => undefined);
        if (state?.status === 'pending' && !state.deferred) redirect({ to: '/onboarding', throw: true });
    },
    loaderDeps: ({ search }) => ({ area: search.activity ?? null }),
    // Prefetches everything at once. Home waits briefly for its sections' lists, which decide how tall each section is,
    // so a quick engine paints Home once instead of growing every section under the reader; a slow one gets the
    // skeletons after SECTIONS_WAIT_MS, and a failing list still costs only its own section.
    loader: async ({ context, deps }) => {
        const { queryClient, engineApi } = context;
        const prefetch = (promise: Promise<unknown>) => {
            promise.catch(() => undefined);
        };
        const sections: Promise<unknown>[] = [];
        const section = (promise: Promise<unknown>) => {
            sections.push(promise.catch(() => undefined));
        };
        // Home's content chunk loads while the engine answers, not after.
        section(loadHomeContent());
        const [access, me] = await Promise.all([
            loadAccess(context),
            queryClient.query({ ...meQueryOptions(engineApi), staleTime: 'static' }),
        ]);
        if (isAllowed(PROJECT_BRIEF_REQUIREMENT, access))
            section(queryClient.query(projectBriefQueryOptions(engineApi)));
        if (access.can('chats.read')) section(queryClient.query(chatListQueryOptions(engineApi, HOME_CHATS)));
        if (isAllowed({ capability: KNOWN_CAPABILITIES.tasks, permission: 'tasks.read' }, access)) {
            for (const state of ['awaiting-user', 'active'] as const) {
                section(queryClient.infiniteQuery(taskListQueryOptions(engineApi, { limit: HOME_TASK_LIMIT, state })));
            }
        }
        if (isAllowed({ capability: KNOWN_CAPABILITIES.runs, permission: 'runs.read' }, access)) {
            section(queryClient.query(runListQueryOptions(engineApi, { status: 'running' })));
        }
        // The guide's line sits above the composer; it decides what to show from these.
        if (access.can('agents.read')) {
            section(queryClient.query(agentListQueryOptions(engineApi, { origin: 'content', limit: 1 })));
        }
        // "Needs you" waits for its every source before it draws, so its own lists belong in the wait too.
        if (isAllowed(WATCH_REQUIREMENT, access)) section(queryClient.query(openHelpRequestsQueryOptions(engineApi)));
        if (isAllowed({ capability: KNOWN_CAPABILITIES.accessRequests, permission: 'members.manage' }, access)) {
            section(queryClient.query(accessRequestListQueryOptions(engineApi)));
        }
        if (isAllowed({ capability: KNOWN_CAPABILITIES.wallet, permission: 'wallet.manage' }, access)) {
            section(queryClient.query(walletQueryOptions(engineApi)));
        }
        if (isAllowed({ capability: KNOWN_CAPABILITIES.members, permission: 'members.manage' }, access)) {
            section(queryClient.query(memberListQueryOptions(engineApi, {})));
            section(queryClient.query(inviteListQueryOptions(engineApi)));
        }
        const externalActivity = isAllowed(EXTERNAL_ACTIVITY_REQUIREMENT, access);
        if (externalActivity)
            prefetch(queryClient.query(externalActivityQueryOptions(engineApi, HOME_EXTERNAL_ACTIVITY)));
        let banner: Promise<unknown> = Promise.resolve();
        if (access.can('agents.read')) {
            prefetch(queryClient.query(agentListQueryOptions(engineApi, AGENT_LOOK_PARAMS)));
            if (homeVariant(knownPermissions(me.permissions)) === 'control-center') {
                // Waited for in full: the update banner sits above everything, so arriving late it pushed the page down.
                banner = queryClient.query(securityOverviewQueryOptions(engineApi)).catch(() => undefined);
                if (!externalActivity) {
                    prefetch(loadActivityFeed());
                    prefetch(queryClient.infiniteQuery(activityFeedQueryOptions(engineApi, deps.area)));
                }
            }
        }
        await Promise.all([
            banner,
            Promise.race([
                Promise.all(sections),
                new Promise((resolve) => {
                    setTimeout(resolve, SECTIONS_WAIT_MS);
                }),
            ]),
        ]);
    },
    component: HomePage,
});
