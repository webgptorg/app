import { EngineApiContractError } from '@ptbk/engine-api';
import type { PreferenceStorage } from '@ptbk/ui';

import { shouldRetryQuery } from '../../app/api-errors';

const STORAGE_KEY = 'ptbk.onboarding.handoff';
const RESUME_WINDOW_MS = 15 * 60_000;

/** Storage is per engine origin and holds only the time the owner confirmed creation. */
export function readHandoffStart(storage: PreferenceStorage | undefined): number | null {
    try {
        const startedAt = Number(storage?.getItem(STORAGE_KEY));
        const age = Date.now() - startedAt;
        return startedAt > 0 && age >= 0 && age < RESUME_WINDOW_MS ? startedAt : null;
    } catch {
        return null;
    }
}

export function writeHandoffStart(storage: PreferenceStorage | undefined, startedAt: number | null): void {
    try {
        storage?.setItem(STORAGE_KEY, startedAt === null ? '' : String(startedAt));
    } catch {
        // The current page can keep waiting when site storage is blocked.
    }
}

/** A lost connection or a gateway response leaves the outcome of the confirmation unknown. */
export function isHandoffInterruption(error: unknown): boolean {
    return (
        shouldRetryQuery(0, error) ||
        (error instanceof EngineApiContractError && /\bstatus 5\d{2} with content type /u.test(error.message))
    );
}
