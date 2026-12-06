import type { ReadWalletRequest } from '@ptbk/engine-api';

import { m } from '../../paraglide/messages';
import { siteName } from './wallet-origin';

/** Who needs access, which service it is for and what step the owner needs to take. */
export function walletRequestHeadline(request: ReadWalletRequest): string {
    const agent = request.agents[0] ?? m.wallet_request_system_agent();
    const site = siteName(request.origin);
    switch (request.problem) {
        case 'rejected':
            return m.wallet_request_rejected({ agent, site });
        case 'field':
            return m.wallet_request_field({ agent, site });
        case 'code':
            return m.wallet_request_code({ agent, site });
        case 'locked':
            return m.wallet_request_locked({ agent, site });
        case 'missing':
        case 'unknown':
            return m.wallet_request_missing({ agent, site });
    }
}
