import { Button, STATUS_TINT_CLASSES } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';

import { cx } from '../../app/cx';
import { useEngineApi } from '../../app/engine-api-context';
import { ButtonLink } from '../../app/link';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { ONBOARDING_REQUIREMENT } from '../onboarding/onboarding-feature';
import { onboardingQueryOptions } from '../onboarding/onboarding-queries';
import { PROJECT_INTEGRATIONS, useProjectIntegrations } from './project-integrations-queries';
import { useProjectAction } from './use-project-action';

export const HOST_LABELS = { claude: 'Claude', cursor: 'Cursor', codex: 'Codex' } as const;

/** Detection is read-only. Only a deliberate preview asks the engine to read the selected configuration. */
export function ImportOffer() {
    const allowed = useAllows(PROJECT_INTEGRATIONS);
    const onboardingAllowed = useAllows(ONBOARDING_REQUIREMENT);
    const onboarding = useQuery({ ...onboardingQueryOptions(useEngineApi()), enabled: allowed && onboardingAllowed });
    const visible = allowed && (!onboardingAllowed || onboarding.data?.status === 'completed');
    const imports = useProjectIntegrations(visible).data?.imports;
    const action = useProjectAction();
    if (!visible || !imports?.length) return null;
    return (
        <div
            role="status"
            className={cx('soft-surface flex flex-wrap items-center gap-3 px-4 py-2.5', STATUS_TINT_CLASSES.info)}
        >
            <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
                <Info aria-hidden className="size-4 shrink-0 text-info" />
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <h2 className="text-sm font-medium">
                        {m.sources_import_offer({ sources: imports.map((source) => HOST_LABELS[source]).join(', ') })}
                    </h2>
                    <p className="text-xs text-text-muted">{m.sources_offer_detail()}</p>
                </div>
            </div>
            <div className="ms-auto flex flex-wrap items-center gap-2">
                <ButtonLink to="/settings/project-integrations" search={{ view: 'import' }} size="sm" variant="ghost">
                    {m.sources_review()}
                </ButtonLink>
                <Button
                    size="sm"
                    variant="ghost"
                    loading={action.pending}
                    onClick={() => {
                        action.run({ op: 'dismiss' });
                    }}
                >
                    {m.sources_offer_hide()}
                </Button>
            </div>
        </div>
    );
}
