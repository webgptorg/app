import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { ReadSecurityOverview } from '@ptbk/engine-api';
import { Button } from '@ptbk/ui';

import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useStepUpAwareMutation } from '../../app/mutations';
import { useAccess } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { securityKeys } from '../security/security-keys';

const PRIORITIZE_TIMEOUT_MS = 30_000;

export function PrioritizeEngineUpdateButton({ update }: { readonly update: ReadSecurityOverview['update'] }) {
    const access = useAccess();
    const engineApi = useEngineApi();
    const prioritize = useStepUpAwareMutation({
        mutationFn: async (version: string) =>
            unwrap(await engineApi.updates.prioritizeEngine(version, AbortSignal.timeout(PRIORITIZE_TIMEOUT_MS))),
        invalidates: [securityKeys.overview()],
        successMessage: () => m.updates_engine_prioritized(),
        errorMessage: (failure) =>
            failure.kind === 'problem' && failure.problem.code === 'engine-update-not-pending'
                ? m.updates_engine_no_longer_pending()
                : m.updates_engine_prioritize_failed(),
    });

    const { availableVersion, canPrioritize, prioritized, status } = update;
    if (
        !access.supports(KNOWN_CAPABILITIES.engineUpdatePriority) ||
        !access.can('settings.manage') ||
        !canPrioritize ||
        prioritized ||
        availableVersion === null ||
        status !== 'pending'
    ) {
        return null;
    }

    return (
        <Button
            type="button"
            variant="primary"
            size="sm"
            loading={prioritize.isPending}
            onClick={() => {
                prioritize.mutate(availableVersion);
            }}
        >
            {m.updates_engine_prioritize_now()}
        </Button>
    );
}
