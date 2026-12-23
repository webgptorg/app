import { Skeleton } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';

import { EXTERNAL_ACTIVITY_REQUIREMENT } from '../external-activity/external-activity-queries';
import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';
import { chatListQueryOptions } from '../chat/chat-queries';
import { ONBOARDING_REQUIREMENT } from '../onboarding/onboarding-feature';
import { onboardingQueryOptions } from '../onboarding/onboarding-queries';
import { useMemberProfile } from '../session/profile-queries';
import { useCurrentMember } from '../session/use-current-member';
import { HomeHeader } from './home-header';
import { homeVariant } from './home-variant';

/** Every thread the member can see, newest first: the one list Needs you, Working now and Recent chats all read. */
export const HOME_CHATS = {} as const;

/** Home's content and its activity feed load as chunks of their own; the route loader starts both with the data. */
export const loadHomeContent = () => import('./home-content');
export const loadActivityFeed = () => import('./activity/activity-feed');
const HomeContent = lazy(() => loadHomeContent().then((module) => ({ default: module.HomeContent })));
const HomeExternalActivity = lazy(() =>
    import('../external-activity/home-external-activity').then((module) => ({ default: module.HomeExternalActivity })),
);
const ActivityFeed = lazy(() => loadActivityFeed().then((module) => ({ default: module.ActivityFeed })));
const UpdateBanner = lazy(() => loadHomeContent().then((module) => ({ default: module.UpdateBanner })));
const OnboardingNotice = lazy(() => loadHomeContent().then((module) => ({ default: module.OnboardingNotice })));
const MemberProfilePrompt = lazy(() =>
    import('../settings/member-profile-section').then((module) => ({ default: module.MemberProfileSection })),
);

/**
 * The first screen after sign-in, Chatter-first: ask anything, then what waits on you, what is running and your recent
 * chats. Members who oversee the engine also get update notices and, last, the recent activity as table-like rows.
 */
export function HomePage() {
    const engineApi = useEngineApi();
    const { permissions, displayName, isDefaultName } = useCurrentMember();
    const { available, query } = useMemberProfile();
    const profile = available ? query.data : undefined;
    const greetingName = profile === undefined ? (isDefaultName ? null : displayName) : profile.displayName;
    const oversees = homeVariant(permissions) === 'control-center';
    const chatsVisible = useAllows({ permission: 'chats.read' });
    const canAsk = useAllows({ permission: 'chats.write' });
    const onboardingAllowed = useAllows(ONBOARDING_REQUIREMENT);
    const onboarding = useQuery({ ...onboardingQueryOptions(engineApi), enabled: onboardingAllowed }).data;
    const showOnboarding = onboardingAllowed && onboarding !== undefined && onboarding.status !== 'completed';
    // The feed (`GET /activity`) needs `agents.read` too: activity is about agents.
    const externalActivityVisible = useAllows(EXTERNAL_ACTIVITY_REQUIREMENT);
    const activityVisible = useAllows({ permission: 'agents.read' }) && oversees;
    const chats = useQuery({ ...chatListQueryOptions(engineApi, HOME_CHATS), enabled: chatsVisible });
    return (
        <section aria-labelledby="page-title" className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-8 pt-6">
            <HomeHeader now={new Date()} name={greetingName} />
            {oversees ? (
                <Suspense fallback={null}>
                    <UpdateBanner />
                </Suspense>
            ) : null}
            {showOnboarding ? (
                <Suspense fallback={null}>
                    <OnboardingNotice />
                </Suspense>
            ) : null}
            {profile?.displayName === null && !profile.promptDismissed ? (
                <Suspense fallback={null}>
                    <MemberProfilePrompt firstVisit />
                </Suspense>
            ) : null}
            {/* One boundary: a feed that arrived before the content above it was pushed down the page when it did. */}
            <Suspense fallback={<ContentFallback canAsk={canAsk} />}>
                <HomeContent
                    canAsk={canAsk}
                    chatsVisible={chatsVisible}
                    chats={chatsVisible ? chats.data?.items : []}
                    chatsFailed={chats.isError}
                />
                {externalActivityVisible ? <HomeExternalActivity /> : activityVisible ? <ActivityFeed /> : null}
            </Suspense>
        </section>
    );
}

/** The composer's and the sections' shapes, for the moment their chunk takes to arrive, so nothing jumps. */
function ContentFallback({ canAsk }: { readonly canAsk: boolean }) {
    return (
        <div aria-busy="true" className="flex flex-col gap-8">
            {canAsk ? <Skeleton shape="block" className="h-13 w-full rounded-[1.5rem]" /> : null}
            <Skeleton shape="block" className="h-24 w-full" />
            <Skeleton shape="block" className="h-24 w-full" />
        </div>
    );
}
