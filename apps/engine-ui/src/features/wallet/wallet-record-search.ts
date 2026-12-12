import type { ReadWalletRecord } from '@ptbk/engine-api';

import { matchesQuery } from '../shell/palette/palette-match';

/** Search only the Wallet's existing display metadata, not request text or extra login fields. */
export function matchesWalletRecord(query: string, record: ReadWalletRecord): boolean {
    return matchesQuery(query, [record.origin, record.label, record.username ?? '']);
}

/** Keep the existing Wallet row fragment, with only the opaque ID in the link. */
export function walletRecordAnchor(id: ReadWalletRecord['id']): string {
    return `wallet-${id}`;
}
