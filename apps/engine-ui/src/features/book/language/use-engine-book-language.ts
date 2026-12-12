import { useQuery } from '@tanstack/react-query';

import { useEngineApi } from '../../../app/engine-api-context';
import { engineInfoQueryOptions } from '../../engine/engine-queries';

/** Reuse the shell's engine info. Reading the vocabulary requires no Book editing capability. */
export function useEngineBookLanguage() {
    return useQuery(engineInfoQueryOptions(useEngineApi())).data?.bookLanguage;
}
