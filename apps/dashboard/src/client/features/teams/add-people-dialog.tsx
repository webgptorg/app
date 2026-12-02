import { Button, Checkbox, Dialog, Skeleton } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { m } from '../../../paraglide/messages';
import { apiRoutes, type TeamView } from '../../../shared/api/routes';
import { useApiClient } from '../../api/api-client-context';
import { dataOrThrow } from '../../api/queries';
import { useAppMutation } from '../../core/mutations';
import { teamKeys, teamPeopleQuery } from './team-queries';

/**
 * "Add people": people already in the organization, ticked into the team. Team admins use it too (ADR 0026), so it
 * reads the team's own picker, which names people by email only; bringing in someone new stays an invitation.
 */
export function AddPeopleDialog(props: {
    readonly open: boolean;
    readonly team: TeamView;
    readonly onClose: () => void;
}) {
    return (
        <Dialog
            open={props.open}
            onClose={props.onClose}
            title={m.team_add_title({ name: props.team.name })}
            description={m.team_add_body()}
        >
            {props.open ? <AddPeopleForm {...props} /> : null}
        </Dialog>
    );
}

function AddPeopleForm(props: Parameters<typeof AddPeopleDialog>[0]) {
    const api = useApiClient();
    const { teamId } = props.team;
    const people = useQuery(teamPeopleQuery(api, teamId));
    const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
    const [submitted, setSubmitted] = useState(false);
    const add = useAppMutation({
        mutationFn: async () => {
            for (const userId of chosen) {
                dataOrThrow(await api.call(apiRoutes.addTeamMember, { params: { teamId }, body: { userId } }));
            }
            return chosen.size;
        },
        invalidates: [teamKeys.team(teamId), teamKeys.teamPeople(teamId), teamKeys.all, teamKeys.people],
        successMessage: (count) => m.team_added({ count }),
        onSuccess: props.onClose,
    });
    if (people.isPending) {
        return (
            <div>
                <span className="sr-only">{m.loading()}</span>
                <Skeleton className="h-24 w-full" />
            </div>
        );
    }
    const candidates = people.data ?? [];
    return (
        <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault();
                setSubmitted(true);
                if (chosen.size > 0) {
                    add.mutate();
                }
            }}
        >
            {candidates.length === 0 ? (
                <p className="text-sm text-text-muted">{m.team_add_none()}</p>
            ) : (
                <fieldset className="flex max-h-72 flex-col gap-2 overflow-y-auto">
                    <legend className="sr-only">{m.team_add_people()}</legend>
                    {candidates.map((person) => (
                        <Checkbox
                            key={person.userId}
                            label={person.email}
                            checked={chosen.has(person.userId)}
                            onChange={(event) => {
                                const next = new Set(chosen);
                                if (event.target.checked) {
                                    next.add(person.userId);
                                } else {
                                    next.delete(person.userId);
                                }
                                setChosen(next);
                            }}
                        />
                    ))}
                </fieldset>
            )}
            {submitted && chosen.size === 0 && candidates.length > 0 ? (
                <p role="alert" className="text-sm text-danger">
                    {m.team_add_pick()}
                </p>
            ) : null}
            <p className="text-xs text-text-muted">{m.team_add_ask()}</p>
            <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={props.onClose}>
                    {m.team_cancel()}
                </Button>
                {candidates.length === 0 ? null : (
                    <Button type="submit" variant="primary" loading={add.isPending}>
                        {m.team_add_submit()}
                    </Button>
                )}
            </div>
        </form>
    );
}
