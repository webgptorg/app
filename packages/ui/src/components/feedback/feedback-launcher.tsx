import { MessageSquare } from 'lucide-react';

import { cx } from '../../internal/cx';
import { buttonClassName } from '../button/button';

export interface FeedbackLauncherProps {
    readonly label: string;
    readonly onOpen: () => void;
    /**
     * Where the launcher shows, as breakpoint classes (e.g. `max-xl:hidden`): an app hides it where it would cover its
     * own controls, and keeps the menu entry for those screens.
     */
    readonly className?: string;
}

/** The always-visible way to report a problem: a pill pinned to the bottom-right corner that opens the reporter. */
export function FeedbackLauncher({ label, onOpen, className }: FeedbackLauncherProps) {
    return (
        <button
            type="button"
            onClick={onOpen}
            className={buttonClassName(
                'secondary',
                'sm',
                cx('fixed end-4 bottom-4 z-20 gap-1.5 rounded-pill shadow-raised print:hidden', className),
            )}
        >
            <MessageSquare aria-hidden="true" className="size-4" />
            {label}
        </button>
    );
}
