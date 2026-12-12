import type { Registration, RegistrationStore, Removal } from '../domain/registration/registration';

export interface MemoryRegistrationStore extends RegistrationStore {
    /** Forgets the registration, as if `registration.json` were deleted. */
    clear(): void;
}

export function createMemoryRegistrationStore(
    initial: Registration | null = null,
    initialRemoval: Removal | null = null,
): MemoryRegistrationStore {
    let stored = initial;
    let removal = initialRemoval;
    return {
        load: () => Promise.resolve(stored),
        save(registration) {
            stored = registration;
            return Promise.resolve();
        },
        loadRemoval: () => Promise.resolve(removal),
        saveRemoval(next) {
            removal = next;
            return Promise.resolve();
        },
        forget() {
            stored = null;
            removal = null;
            return Promise.resolve();
        },
        clear() {
            stored = null;
        },
    };
}
