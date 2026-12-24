import type { PreferenceStorage } from '@ptbk/ui';

export const SEEN_VERSION_STORAGE_KEY = 'ptbk.ui.seenVersion';

/**
 * Whether this load is the first of a new app version in this browser, remembering the version either way. The very
 * first visit is not an update, and a browser that refuses storage never hears the tune rather than on every load.
 */
export function isFirstLoadAfterUpdate(storage: PreferenceStorage | undefined, version: string): boolean {
    if (storage === undefined) return false;
    try {
        const seen = storage.getItem(SEEN_VERSION_STORAGE_KEY);
        if (seen === version) return false;
        storage.setItem(SEEN_VERSION_STORAGE_KEY, version);
        return seen !== null;
    } catch {
        return false;
    }
}
