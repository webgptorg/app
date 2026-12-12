import type { OwnerSetupStorage } from '../engines/owner-handoff';

/**
 * Holds a report handed over from a project between the route that read it and the page that shows it. The route
 * strips the fragment from the address at once (a replacing redirect) and the report waits here under a one-time key
 * that the page's address carries instead. It stays in memory; only when sign-in has to come first is it also kept in
 * this tab's `sessionStorage`, in one slot, until Send or Discard. The inbox holds the fragment as it came: the page
 * parses it strictly, from memory and from storage alike, so the shell carries no parser.
 */
export interface FeedbackInbox {
    /** Takes a fragment and answers the key to find it under. */
    readonly receive: (fragment: string) => string;
    /** Keeps the fragment across the sign-in redirect; false when the browser refuses storage. */
    readonly persist: (key: string) => boolean;
    readonly peek: (key: string) => string | null;
    readonly forget: (key: string) => void;
}

const STORAGE_KEY = 'ptbk.feedback';
export const FEEDBACK_KEY = /^[A-Za-z0-9_-]{22}$/;
/** `#r=` and `HANDOFF_MAX_LENGTH` characters; anything longer is no report and is not kept, let alone stored. */
const MAX_FRAGMENT_LENGTH = 1_000_003;

function randomKey(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '');
}

export function createFeedbackInbox(storage: OwnerSetupStorage | undefined): FeedbackInbox {
    const held = new Map<string, string>();
    const clearStorage = () => {
        try {
            storage?.removeItem(STORAGE_KEY);
        } catch {
            // Nothing was kept where storage is refused.
        }
    };
    return {
        receive: (fragment) => {
            const key = randomKey();
            // One report at a time: a new link replaces whatever an earlier one left behind.
            held.clear();
            clearStorage();
            held.set(key, fragment.length <= MAX_FRAGMENT_LENGTH ? fragment : '');
            return key;
        },
        persist: (key) => {
            const fragment = held.get(key);
            if (fragment === undefined || fragment === '' || storage === undefined) return false;
            try {
                storage.setItem(STORAGE_KEY, JSON.stringify({ key, fragment }));
                return true;
            } catch {
                return false;
            }
        },
        peek: (key) => {
            const fragment = held.get(key);
            if (fragment !== undefined) return fragment;
            let stored: unknown;
            try {
                stored = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
            } catch {
                return null;
            }
            if (
                typeof stored !== 'object' ||
                stored === null ||
                !('key' in stored) ||
                !('fragment' in stored) ||
                stored.key !== key ||
                typeof stored.fragment !== 'string' ||
                stored.fragment.length > MAX_FRAGMENT_LENGTH
            ) {
                return null;
            }
            held.set(key, stored.fragment);
            return stored.fragment;
        },
        forget: (key) => {
            held.delete(key);
            clearStorage();
        },
    };
}
