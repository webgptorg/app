import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { KeyRound } from 'lucide-react';

import { defineFeature } from '../../app/registry/feature';
import { m } from '../../paraglide/messages';
import { useWalletPaletteResults } from './wallet-palette-search';

/** The engine's Wallet (`wallet@1`): saved logins without secrets and the logins agents are waiting for. */
export const walletFeature = defineFeature({
    id: 'wallet',
    requires: { capability: KNOWN_CAPABILITIES.wallet, permission: 'wallet.read' },
    nav: { group: 'admin', order: 30, label: m.nav_wallet, icon: KeyRound, to: '/wallet' },
    paletteSearch: { id: 'wallet', label: m.nav_wallet, useResults: useWalletPaletteResults },
    commands: [
        {
            id: 'wallet.add',
            label: m.wallet_add_login,
            keywords: () => [m.nav_wallet(), m.wallet_add_keywords()],
            to: '/wallet',
            search: { dialog: 'new' },
            requires: { capability: KNOWN_CAPABILITIES.wallet, permission: 'wallet.manage' },
        },
    ],
});
