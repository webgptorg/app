import { MessageSquare } from 'lucide-react';
import { createPortal } from 'react-dom';

import { cx } from '../../internal/cx';

export interface FeedbackLauncherProps {
    readonly label: string;
    readonly onOpen: () => void;
    /**
     * Where the launcher shows, as breakpoint classes (e.g. `max-xl:hidden`): an app hides it where it would cover its
     * own controls, and keeps the menu entry for those screens.
     */
    readonly className?: string;
}

/**
 * The always-visible way to report a problem: a pill pinned to the bottom-right corner that opens the reporter.
 * Portalled to `body`, because an ancestor with a backdrop filter or transform (the dashboard's blurred header) would
 * otherwise pin it to that ancestor instead of the viewport.
 */
export function FeedbackLauncher({ label, onOpen, className }: FeedbackLauncherProps) {
    return createPortal(
        <button
            type="button"
            onClick={onOpen}
            className={cx(
                'fixed end-4 bottom-4 z-20 inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-pill border border-hairline bg-raised px-3 text-sm font-medium whitespace-nowrap text-text shadow-raised select-none hover:bg-hover print:hidden',
                'motion-safe:transition-colors motion-safe:duration-(--motion-state)',
                className,
            )}
        >
            <MessageSquare aria-hidden="true" className="size-4" />
            {label}
        </button>,
        document.body,
    );
}
