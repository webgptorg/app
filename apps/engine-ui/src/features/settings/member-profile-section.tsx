import { MemberDisplayName, type MemberProfile, type UpdateMemberProfileBody } from '@ptbk/engine-api';
import { Button, Input, Section, Skeleton } from '@ptbk/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { m } from '../../paraglide/messages';
import { memberKeys } from '../members/members-keys';
import { useMemberProfile } from '../session/profile-queries';
import { sessionKeys } from '../session/session-keys';

export function MemberProfileSection({ firstVisit = false }: { readonly firstVisit?: boolean }) {
    const { available, query } = useMemberProfile();
    if (!available) return null;
    const profile = query.data;
    if (firstVisit && (profile === undefined || profile.displayName !== null || profile.promptDismissed)) return null;
    return (
        <Section
            title={firstVisit ? m.profile_first_visit() : m.profile_title()}
            description={m.profile_hint()}
            divided={false}
        >
            {profile === undefined ? (
                query.isError ? (
                    <p role="status">{m.profile_load_failed()}</p>
                ) : (
                    <Skeleton className="h-10 w-full max-w-sm" />
                )
            ) : (
                <ProfileForm profile={profile} firstVisit={firstVisit} />
            )}
        </Section>
    );
}

function ProfileForm({ profile, firstVisit }: { readonly profile: MemberProfile; readonly firstVisit: boolean }) {
    const engineApi = useEngineApi();
    const queryClient = useQueryClient();
    const inputId = useId();
    const [draft, setDraft] = useState<string>();
    const value = draft ?? profile.displayName ?? profile.suggestedDisplayName ?? '';
    const name = MemberDisplayName.safeParse(value);
    const save = useMutation({
        mutationFn: async (change: UpdateMemberProfileBody) =>
            unwrap(await engineApi.me.updateProfile(change, AbortSignal.timeout(30_000))),
        onSuccess: async (saved) => {
            queryClient.setQueryData(sessionKeys.profile(), saved);
            setDraft(undefined);
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: sessionKeys.me() }),
                queryClient.invalidateQueries({ queryKey: memberKeys.all }),
            ]);
        },
    });
    const canSave = name.success && name.data !== profile.displayName && !save.isPending;
    return (
        <form
            className="flex max-w-sm flex-col gap-2"
            onSubmit={(event) => {
                event.preventDefault();
                if (canSave) save.mutate({ displayName: name.data });
            }}
        >
            <label htmlFor={inputId} className="text-sm font-medium">
                {m.profile_display_name()}
            </label>
            <Input
                id={inputId}
                value={value}
                autoComplete="nickname"
                maxLength={256}
                disabled={save.isPending}
                onChange={(event) => {
                    setDraft(event.currentTarget.value);
                    save.reset();
                }}
            />
            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={!canSave}>
                    {m.profile_save()}
                </Button>
                {firstVisit ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={save.isPending}
                        onClick={() => {
                            save.mutate({ dismiss: true });
                        }}
                    >
                        {m.profile_skip()}
                    </Button>
                ) : null}
                {save.isSuccess ? (
                    <span role="status" className="text-sm text-text-muted">
                        {m.profile_saved()}
                    </span>
                ) : null}
            </div>
            {save.isError ? <p role="alert">{m.profile_save_failed()}</p> : null}
        </form>
    );
}
