import type { LiveSessionId, WalletDesktopStatus } from '@ptbk/engine-api';
import { Button, Dialog } from '@ptbk/ui';
import { Monitor } from 'lucide-react';
import { useState } from 'react';

import { m } from '../../paraglide/messages';
import { useResumedStepUp } from '../step-up/step-up';
import { DESKTOP_ACTION, parseDesktopIntent } from './use-wallet-desktop';

interface WalletDesktopControlProps {
    readonly sessionId: LiveSessionId;
    readonly status: WalletDesktopStatus;
    readonly starting: boolean;
    readonly onConfirm: () => void;
}

/** A deliberate escalation. Availability checks and mounting this component cannot open the desktop. */
export function WalletDesktopControl({ sessionId, status, starting, onConfirm }: WalletDesktopControlProps) {
    const [requested, setRequested] = useState(false);
    const [ignored, setIgnored] = useState(false);
    const resumed = useResumedStepUp(DESKTOP_ACTION, parseDesktopIntent);
    const close = () => {
        setRequested(false);
        setIgnored(true);
    };
    if (status.state === 'unavailable') {
        if (status.reason === 'not-pending') return null;
        return (
            <p className="text-xs text-text-muted" role="status">
                {status.reason === 'headless'
                    ? m.wallet_desktop_headless()
                    : status.reason === 'busy'
                      ? m.wallet_desktop_busy()
                      : m.wallet_desktop_unavailable()}
            </p>
        );
    }
    if (status.state !== 'available') return null;
    return (
        <>
            <Button
                className="min-h-11 w-full justify-start"
                loading={starting}
                onClick={() => {
                    setRequested(true);
                }}
            >
                <Monitor aria-hidden className="size-4 shrink-0" />
                <span className="whitespace-normal text-left">{m.wallet_desktop_control()}</span>
            </Button>
            <Dialog
                open={requested || (!ignored && resumed === sessionId)}
                onClose={close}
                title={m.wallet_desktop_confirm_title()}
                description={m.wallet_desktop_confirm_body()}
            >
                <div className="flex flex-wrap justify-end gap-2">
                    <Button className="min-h-11" onClick={close}>
                        {m.ui_cancel()}
                    </Button>
                    <Button
                        variant="primary"
                        className="min-h-11"
                        loading={starting}
                        onClick={() => {
                            close();
                            onConfirm();
                        }}
                    >
                        {m.wallet_desktop_confirm()}
                    </Button>
                </div>
            </Dialog>
        </>
    );
}
