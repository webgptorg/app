import { ActionMenu, Button, ConfirmDialog, CopyButton } from '@ptbk/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { m } from '../../../paraglide/messages';
import { apiRoutes, type EngineView } from '../../../shared/api/routes';
import { engineLabel } from '../../../shared/engine-label';
import { useApiClient } from '../../api/api-client-context';
import { dataOrThrow, queryKeys } from '../../api/queries';
import { useAppMutation } from '../../core/mutations';
import { usePasskeyPrompt } from '../passkeys/use-passkey-prompt';
import { ceremonyFailureMessage } from '../passkeys/ceremony-messages';
import { StepUpFailedError, useStepUp } from '../step-up/step-up';

/** The engine's own command (ADR 0028, d); the same on every install, so it is not translated. */
const UNINSTALL_COMMAND = 'ptbk uninstall';

/**
 * The project's ⋯ menu, whose one item is "Remove project" (ADR 0028): destructive actions live there, never as a filled
 * red button on the page (docs/design/ui.md, Patterns). The passkey check removing needs is the confirmation, so the
 * dialog asks for no typed phrase; it runs from the dialog's own button, so a second modal never opens on top of it,
 * and its failure shows in the dialog, which stays open for another try.
 */
export function EngineActionMenu(props: { readonly engine: EngineView; readonly name: string }) {
    const api = useApiClient();
    const queryClient = useQueryClient();
    const { needsStepUp, stepUpInPlace } = useStepUp();
    const [open, setOpen] = useState(false);
    const confirmation = useRef<symbol | null>(null);
    const { waitForPrompt, reopen } = usePasskeyPrompt(open);
    const { engineId } = props.engine;
    const remove = useAppMutation({
        stepUp: { inPlace: waitForPrompt },
        mutationFn: async (requested: symbol) => {
            if (needsStepUp()) {
                await stepUpInPlace(waitForPrompt);
            }
            if (confirmation.current !== requested) {
                throw new StepUpFailedError({ kind: 'passkey', reason: 'cancelled' });
            }
            return dataOrThrow(await api.call(apiRoutes.removeEngine, { params: { engineId } })).engine;
        },
        invalidates: [queryKeys.engines],
        successMessage: () => m.engine_removed(),
        onSuccess: (engine) => {
            queryClient.setQueryData(queryKeys.engine(engineId), engine);
            confirmation.current = null;
            setOpen(false);
        },
    });
    const close = () => {
        confirmation.current = null;
        setOpen(false);
        remove.reset();
    };
    const failure = remove.error instanceof StepUpFailedError ? remove.error.failure : null;
    return (
        <>
            <ActionMenu
                label={m.engine_actions({ name: props.name })}
                align="start"
                items={[
                    {
                        kind: 'item',
                        id: 'remove',
                        label: m.engine_remove_button(),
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
                    if (confirmation.current !== null) remove.mutate(confirmation.current);
                }}
                title={m.engine_remove_dialog_title({ name: engineLabel(props.engine) })}
                description={m.engine_remove_dialog_body()}
                confirmLabel={needsStepUp() ? m.engine_remove_confirm_passkey() : m.engine_remove_confirm()}
                tone="danger"
                loading={remove.isPending}
                {...(failure === null ? {} : { error: ceremonyFailureMessage(failure, 'authenticate') })}
            >
                <p className="text-sm">{m.engine_remove_dialog_copied()}</p>
                <div className="flex flex-col gap-2">
                    <p className="text-sm">{m.engine_remove_dialog_uninstall()}</p>
                    <div className="flex items-center justify-between gap-2 rounded-control border border-hairline bg-(--code-text-bg) py-1 ps-3 pe-1 text-(--code-text-text)">
                        <code className="min-w-0 font-mono text-sm wrap-anywhere">{UNINSTALL_COMMAND}</code>
                        <CopyButton value={UNINSTALL_COMMAND} label={m.engine_remove_copy()} showLabel />
                    </div>
                </div>
                {reopen === null ? null : <Button onClick={reopen}>{m.passkey_reopen_prompt()}</Button>}
            </ConfirmDialog>
        </>
    );
}
