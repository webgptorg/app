import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { KeyRound } from 'lucide-react';

import { useEngineApi } from '../../app/engine-api-context';
import type { PaletteSearch } from '../../app/registry/feature';
import { loginTitle } from './login-title';
import { siteName } from './wallet-origin';
import { walletQueryOptions } from './wallet-queries';
import { matchesWalletRecord, walletRecordAnchor } from './wallet-record-search';

const WALLET_RESULTS = 8;

/** The Wallet feature already requires wallet@1 and wallet.read. Reuse its overview without sending it the query. */
export function useWalletPaletteResults(query: string): PaletteSearch {
    const engineApi = useEngineApi();
    const router = useRouter();
    const enabled = query.trim() !== '';
    const wallet = useQuery({ ...walletQueryOptions(engineApi), enabled, refetchInterval: false });
    const loading = enabled && wallet.isFetching;
    if (!enabled || wallet.isError || wallet.data?.state !== 'ready') return { results: [], loading };

    return {
        loading,
        results: wallet.data.records
            .filter((record) => matchesWalletRecord(query, record))
            .slice(0, WALLET_RESULTS)
            .map((record) => {
                const { title, site } = loginTitle(record.label, siteName(record.origin));
                const detail = [site, record.username].filter((part) => part !== null).join(' · ');
                return {
                    id: record.id,
                    label: title,
                    ...(detail === '' ? {} : { detail }),
                    icon: KeyRound,
                    select: () => {
                        void router.navigate({ to: '/wallet', hash: walletRecordAnchor(record.id) });
                    },
                };
            }),
    };
}
