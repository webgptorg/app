import { Link2 } from 'lucide-react';

import { m } from '../../../paraglide/messages';
import type { EngineView, TeamView } from '../../../shared/api/routes';
import { ButtonLink, Link } from '../../core/link';
import { engineDisplayName, EngineIdentity } from '../engines/engine-identity';
import { EngineStatusPill } from '../engines/engine-status-pill';
import { OpenTeamButton } from './open-team-button';

export function LinkProjectButton(props: { readonly teamId: string; readonly primary?: boolean }) {
    return (
        <ButtonLink
            to="/engines/new"
            search={{ team: props.teamId }}
            variant={props.primary === true ? 'secondary' : 'ghost'}
            size="sm"
        >
            <Link2 aria-hidden className="size-4" />
            {m.team_link_engine()}
        </ButtonLink>
    );
}

/** One project of a team, on the team page and the list alike: its seal and name linking to its page, its status, and Open for people in the team. */
export function ProjectRow(props: {
    readonly team: TeamView;
    readonly engineId: string;
    readonly engine: EngineView | undefined;
}) {
    const { team, engine } = props;
    const name = engine === undefined ? props.engineId : engineDisplayName(team, engine);
    return (
        <li className="flex items-center gap-3 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
                <span className="min-w-0 flex-1">
                    <EngineIdentity engineId={props.engineId} name={name} hostname={engine?.hostname}>
                        <Link to="/engines/$engineId" params={{ engineId: props.engineId }} variant="standalone">
                            {name}
                        </Link>
                    </EngineIdentity>
                </span>
                {engine === undefined ? null : (
                    <span className="ps-9 sm:ps-0">
                        <EngineStatusPill engine={engine} />
                    </span>
                )}
            </div>
            <OpenTeamButton team={team} engineId={props.engineId} engine={engine} />
        </li>
    );
}
