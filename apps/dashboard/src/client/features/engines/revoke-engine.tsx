import { ActionMenu, Button, ConfirmDialog } from '@ptbk/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { m } from '../../../paraglide/messages';
import { apiRoutes, type EngineView } from '../../../shared/api/routes';
import { engineLabel, shortEngineId } from '../../../shared/engine-label';
import { useApiClient } from '../../api/api-client-context';
import { dataOrThrow, queryKeys } from '../../api/queries';
import { useAppMutation } from '../../core/mutations';
import { usePasskeyPrompt } from '../passkeys/use-passkey-prompt';
import { ceremonyFailureMessage } from '../passkeys/ceremony-messages';
import { StepUpFailedError, useStepUp } from '../step-up/step-up';

/**
 * The engine's ⋯ menu, whose one item is "Revoke engine" (D-06): destructive actions live there, never as a filled red
 * button on the page (docs/design/ui.md, Patterns). Revoking is permanent, so the dialog says what that means and asks
 * for the engine ID's first characters before anything is sent. The passkey check revoking needs runs from the dialog's
 * own button, so a second modal never opens on top of it; its failure shows in the dialog, which stays open for another
 * try.
 */
export function EngineActionMenu(props: { readonly engine: EngineView; readonly name: string }) {
    const api = useApiClient();
    const queryClient = useQueryClient();
    const { needsStepUp, stepUpInPlace } = useStepUp();
    const [open, setOpen] = useState(false);
    const confirmation = useRef<symbol | null>(null);
    const { waitForPrompt, reopen } = usePasskeyPrompt(open);
    const { engineId } = props.engine;
    const shortId = shortEngineId(engineId);
    const revoke = useAppMutation({
        stepUp: { inPlace: waitForPrompt },
        mutationFn: async (requested: symbol) => {
            if (needsStepUp()) {
                await stepUpInPlace(waitForPrompt);
            }
            if (confirmation.current !== requested) {
                throw new StepUpFailedError({ kind: 'passkey', reason: 'cancelled' });
            }
            return dataOrThrow(await api.call(apiRoutes.revokeEngine, { params: { engineId } })).engine;
        },
        invalidates: [queryKeys.engines],
        successMessage: () => m.engine_revoked(),
        onSuccess: (engine) => {
            queryClient.setQueryData(queryKeys.engine(engineId), engine);
            confirmation.current = null;
            setOpen(false);
        },
    });
    const close = () => {
        confirmation.current = null;
        setOpen(false);
        revoke.reset();
    };
    const failure = revoke.error instanceof StepUpFailedError ? revoke.error.failure : null;
    return (
        <>
            <ActionMenu
                label={m.engine_actions({ name: props.name })}
                align="start"
                items={[
                    {
                        kind: 'item',
                        id: 'revoke',
                        label: m.engine_revoke_button(),
                        tone: 'danger',
                        onSelect: () => {
                            confirmation.current = Symbol();
                            setOpen(true);
                        },
                    },
                ]}
            />
            <ConfirmDialog
                open={open}
                onClose={close}
                onConfirm={() => {
                    if (confirmation.current !== null) revoke.mutate(confirmation.current);
                }}
                title={m.engine_revoke_dialog_title({ name: engineLabel(props.engine) })}
                description={m.engine_revoke_dialog_body()}
                confirmLabel={needsStepUp() ? m.engine_revoke_confirm_passkey() : m.engine_revoke_confirm()}
                tone="danger"
                confirmPhrase={shortId}
                loading={revoke.isPending}
                {...(failure === null ? {} : { error: ceremonyFailureMessage(failure, 'authenticate') })}
            >
                <ul className="list-disc ps-5 text-sm">
                    <li>{m.engine_revoke_dialog_address()}</li>
                    <li>{m.engine_revoke_dialog_recover()}</li>
                </ul>
                {reopen === null ? null : <Button onClick={reopen}>{m.passkey_reopen_prompt()}</Button>}
            </ConfirmDialog>
        </>
    );
}
