import type { PreferenceStorage } from '@ptbk/ui';
import { describe, expect, it } from 'vitest';

import { SEEN_VERSION_STORAGE_KEY, isFirstLoadAfterUpdate } from './update-tune';

function memoryStorage(initial: Record<string, string> = {}): PreferenceStorage & { data: Map<string, string> } {
    const data = new Map(Object.entries(initial));
    return {
        data,
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => {
            data.set(key, value);
        },
    };
}

describe('isFirstLoadAfterUpdate', () => {
    it('is not an update on the first visit, and remembers the version', () => {
        const storage = memoryStorage();
        expect(isFirstLoadAfterUpdate(storage, '0.2.12-staging.28')).toBe(false);
        expect(storage.data.get(SEEN_VERSION_STORAGE_KEY)).toBe('0.2.12-staging.28');
    });

    it('is an update once, on the first load of a new version', () => {
        const storage = memoryStorage({ [SEEN_VERSION_STORAGE_KEY]: '0.2.12-staging.27' });
        expect(isFirstLoadAfterUpdate(storage, '0.2.12-staging.28')).toBe(true);
        expect(isFirstLoadAfterUpdate(storage, '0.2.12-staging.28')).toBe(false);
    });

    it('stays quiet without storage or when storage throws', () => {
        expect(isFirstLoadAfterUpdate(undefined, '1.0.0')).toBe(false);
        const throwing: PreferenceStorage = {
            getItem: () => {
                throw new DOMException('denied', 'SecurityError');
            },
            setItem: () => undefined,
        };
        expect(isFirstLoadAfterUpdate(throwing, '1.0.0')).toBe(false);
    });
});
