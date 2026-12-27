import { KNOWN_CAPABILITIES, SemVer } from '@ptbk/engine-api';
import type { ReadSecurityOverview } from '@ptbk/engine-api';
import { Button } from '@ptbk/ui';

import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useStepUpAwareMutation } from '../../app/mutations';
import { useAccess } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { securityKeys } from '../security/security-keys';

const MANUAL_ACTION = 'updates.engine-install';

function parseVersion(data: unknown): string | undefined {
    const parsed = SemVer.safeParse(data);
    return parsed.success ? parsed.data : undefined;
}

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

    const request = useStepUpAwareMutation({
        mutationFn: async (version: string) =>
            unwrap(await engineApi.updates.requestEngine(version, AbortSignal.timeout(PRIORITIZE_TIMEOUT_MS))),
        invalidates: [securityKeys.overview()],
        successMessage: () => m.updates_engine_requested(),
        errorMessage: (failure) =>
            failure.kind === 'problem' && failure.problem.code === 'engine-update-not-pending'
                ? m.updates_engine_no_longer_pending()
                : m.updates_engine_request_failed(),
        resumeAs: { action: MANUAL_ACTION, data: (version) => version, rerun: parseVersion },
    });
    const { availableVersion, canPrioritize, prioritized, status } = update;
    const manual =
        access.supports(KNOWN_CAPABILITIES.engineUpdateManual) &&
        update.policy === 'manual' &&
        status === 'available' &&
        update.checkedAt !== null;
    const pending = access.supports(KNOWN_CAPABILITIES.engineUpdatePriority) && canPrioritize && status === 'pending';
    if (!access.can('settings.manage') || prioritized || availableVersion === null || (!manual && !pending)) {
        return null;
    }

    return (
        <Button
            type="button"
            variant="primary"
            size="sm"
            loading={prioritize.isPending || request.isPending}
            onClick={() => {
                if (manual) request.mutate(availableVersion);
                else prioritize.mutate(availableVersion);
            }}
        >
            {m.updates_engine_prioritize_now()}
        </Button>
    );
}
