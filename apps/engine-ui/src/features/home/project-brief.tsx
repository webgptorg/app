import type { ReadChat } from '@ptbk/engine-api';
import { Button, RelativeTime, RobotGuide, Skeleton, useToast } from '@ptbk/ui';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useRef } from 'react';

import { classifyApiError, unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { chatKeys } from '../chat/chat-keys';
import { HomeGuide } from './home-guide';
import { ProjectBriefMarkdown } from './project-brief-markdown';
import { PROJECT_BRIEF_REQUIREMENT, projectBriefQueryOptions } from './project-brief-queries';

const ACTION_TIMEOUT_MS = 30_000;

interface ProjectBriefSlotProps {
    /** The chats this member can read, if the Home list has loaded. */
    readonly chats: readonly ReadChat[] | undefined;
    readonly canDiscuss: boolean;
    readonly canShowAskShortcut: boolean;
}

/** Keep the existing guide until the Console's brief exists, or for members and engines without access to it. */
export function ProjectBriefSlot({ chats, canDiscuss, canShowAskShortcut }: ProjectBriefSlotProps) {
    const allowed = useAllows(PROJECT_BRIEF_REQUIREMENT);
    const engineApi = useEngineApi();
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const toast = useToast();
    const options = projectBriefQueryOptions(engineApi);
    const current = useQuery({ ...options, enabled: allowed });
    const actionInFlight = useRef(false);

    const refresh = useMutation({
        mutationFn: async () => unwrap(await engineApi.projectBrief.refresh(AbortSignal.timeout(ACTION_TIMEOUT_MS))),
        onSuccess: async () => {
            const result = await current.refetch();
            if (result.data?.generating !== true)
                toast.show({ tone: 'info', title: m.home_project_brief_refresh_requested() });
        },
        onError: () => {
            toast.show({ tone: 'danger', title: m.home_project_brief_refresh_failed() });
        },
    });
    const discuss = useMutation({
        mutationFn: async (at: string) =>
            unwrap(await engineApi.projectBrief.discuss({ at }, AbortSignal.timeout(ACTION_TIMEOUT_MS))),
        onSuccess: async ({ chatId }) => {
            void queryClient.invalidateQueries({ queryKey: chatKeys.lists() });
            await navigate({ to: '/chats/$chatId', params: { chatId } });
        },
        onError: () => {
            void current.refetch();
            toast.show({ tone: 'danger', title: m.home_project_brief_discuss_failed() });
        },
    });
    const runAction = (action: () => Promise<unknown>) => {
        if (actionInFlight.current) return;
        actionInFlight.current = true;
        void action()
            .catch(() => undefined)
            .finally(() => {
                actionInFlight.current = false;
            });
    };
    const failure = current.isError ? classifyApiError(current.error) : null;
    // Keep an earlier successful snapshot through outages, but never after the engine denies access.
    const unavailable = failure?.kind === 'problem' && failure.problem.status < 500 && failure.problem.status !== 429;
    const projectBrief = allowed && !unavailable ? current.data : undefined;
    const brief = projectBrief?.brief;
    const generating = projectBrief?.generating === true;
    const busy = refresh.isPending || discuss.isPending;
    const refreshAction = (
        <Button
            size="sm"
            disabled={busy || generating}
            onClick={() => {
                runAction(() => refresh.mutateAsync());
            }}
        >
            {m.home_project_brief_refresh()}
        </Button>
    );
    if (brief == null) {
        if (allowed && current.isPending) {
            return <Skeleton shape="block" className="h-10 w-full max-w-sm" />;
        }
        return (
            <div className="contents">
                <HomeGuide chats={chats} canAsk={canShowAskShortcut} />
                {projectBrief !== undefined ? (
                    <div className="flex items-center gap-2">
                        {refreshAction}
                        {generating ? <span role="status">{m.home_project_brief_generating()}</span> : null}
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <section aria-label={m.home_project_brief_title()} data-home-project-brief>
            <RobotGuide
                size="sm"
                rich
                action={
                    <div className="flex flex-wrap items-center gap-2">
                        {canDiscuss ? (
                            <Button
                                size="sm"
                                variant="primary"
                                disabled={busy}
                                onClick={() => {
                                    runAction(() => discuss.mutateAsync(brief.at));
                                }}
                            >
                                {m.home_project_brief_discuss()}
                            </Button>
                        ) : null}
                        {refreshAction}
                        <span className="text-xs text-text-muted" role="status">
                            {generating ? m.home_project_brief_generating() : null}
                        </span>
                    </div>
                }
            >
                <div className="flex min-w-0 flex-col gap-2">
                    <RelativeTime value={new Date(brief.at)} className="text-xs text-text-muted tabular-nums" />
                    <ProjectBriefMarkdown text={brief.text} chats={chats} />
                </div>
            </RobotGuide>
        </section>
    );
}
