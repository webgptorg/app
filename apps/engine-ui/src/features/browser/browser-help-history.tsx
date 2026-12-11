import type { BrowserHelpRequestId } from '@ptbk/engine-api';
import { Globe } from 'lucide-react';

import { m } from '../../paraglide/messages';
import { useBrowserHelpRequest } from './browser-queries';
import { HelpRequestItem } from './help-request-item';

/** Keep a quiet historical row when the live offer was closed or the engine no longer retains it. */
export function BrowserHelpHistory({ requestId }: { readonly requestId: BrowserHelpRequestId }) {
    const request = useBrowserHelpRequest(requestId);
    if (request.data != null) return <HelpRequestItem request={request.data} as="div" />;
    return (
        <div className="soft-surface flex w-full items-center gap-3 px-4 py-3 text-sm text-text-muted">
            <Globe aria-hidden className="size-4 shrink-0" />
            {request.isPending
                ? m.browser_title_generic()
                : request.isError
                  ? m.browser_error_unavailable()
                  : m.browser_help_no_longer_available()}
        </div>
    );
}
