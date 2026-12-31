import { ManageProjectIntegrationsBody, ProjectIntegrationInput, ProjectIntegrationResult } from '@ptbk/engine-api';
import type { ProjectIntegration } from '@ptbk/engine-api';

import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useStepUpAwareMutation } from '../../app/mutations';
import { m } from '../../paraglide/messages';
import { OneTimeValue } from '../wallet/one-time-value';
import { PROJECT_INTEGRATIONS_KEY } from './project-integrations-queries';

/** Approval and Wallet writes refer to a snapshot of the exact destination shown in the dialog. */
export function sourceInput(item: ProjectIntegration): ProjectIntegrationInput {
    return ProjectIntegrationInput.strip().parse(item);
}

interface ProjectActionVariables {
    readonly payload: OneTimeValue;
    readonly op: ManageProjectIntegrationsBody['op'];
}

/** Keep import files, access keys, OAuth states and return codes out of mutation history and full-page step-up storage. */
export function useProjectAction() {
    const engine = useEngineApi();
    const mutation = useStepUpAwareMutation({
        mutationFn: async ({ payload }: ProjectActionVariables) => {
            const raw = payload.take();
            const answer = await engine.projectIntegrations.manage(
                ManageProjectIntegrationsBody.parse(JSON.parse(raw)),
                AbortSignal.timeout(60_000),
            );
            if (answer.kind === 'problem' && answer.problem.code === 'step-up-required') payload.restore(raw);
            return new OneTimeValue(JSON.stringify(unwrap(answer)));
        },
        invalidates: [PROJECT_INTEGRATIONS_KEY],
        errorMessage: (failure) => {
            if (failure.kind === 'problem') {
                const code = failure.problem.code;
                if (code === 'revision-conflict') return m.sources_changed();
                if (code === 'wallet-not-ready') return m.wallet_not_ready_failure();
                if (code === 'name-taken') return m.integration_name_taken_field();
                if (code === 'validation-failed') return m.sources_invalid();
                if (code === 'payload-too-large') return m.sources_import_failed();
            }
            return m.error_mutation_failed();
        },
        successMessage: (_, { op }) =>
            op === 'test'
                ? m.sources_checked()
                : op === 'preview' || op === 'oauth' || op === 'dismiss'
                  ? undefined
                  : m.sources_saved(),
    });
    function run(body: ManageProjectIntegrationsBody, done?: (result: ProjectIntegrationResult) => void) {
        mutation.mutate(
            { op: body.op, payload: new OneTimeValue(JSON.stringify(body)) },
            {
                onSuccess: (output) => {
                    const raw = output.take();
                    if (done) done(ProjectIntegrationResult.parse(JSON.parse(raw)));
                },
            },
        );
    }
    return { pending: mutation.isPending, run };
}
