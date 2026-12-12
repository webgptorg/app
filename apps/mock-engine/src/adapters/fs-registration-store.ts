import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { EngineId, RegisterEngineResponse, Timestamp } from '@ptbk/protocol';
import { z } from 'zod';

import type { Registration, RegistrationStore, Removal } from '../domain/registration/registration';
import { currentUid, lstatOrNull, privacyProblem, replacePrivateFile, syncDirectory } from './private-files';

export const REGISTRATION_FILE = 'registration.json';
/** Next to the registration, in a file of its own: a refused registration can tell the engine it was removed too. */
export const REMOVAL_FILE = 'removal.json';

const MAX_FILE_BYTES = 16 * 1024;

/**
 * What `registration.json` holds: the dashboard's response as checked, and which dashboard sent it. Never the link
 * code, and not the owner setup commitment, which is a setup slot that must not outlive its 30 minutes (ADR 0023).
 */
const StoredRegistration = z.strictObject({
    v: z.literal(1),
    dashboardUrl: z.url({ protocol: /^https$/ }).max(2048),
    ...RegisterEngineResponse.omit({ ownerSetupCommitment: true }).shape,
});

const StoredRemoval = z.strictObject({
    v: z.literal(1),
    engineId: EngineId,
    dashboardUrl: z.url({ protocol: /^https$/ }).max(2048),
    removedAt: Timestamp,
});

/** A registration file that cannot be trusted or read. Messages name the path, never its content. */
export class RegistrationStoreError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'RegistrationStoreError';
    }
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

function parse(text: string): Registration | null {
    const parsed = StoredRegistration.safeParse(parseJson(text));
    if (!parsed.success) return null;
    const { dashboardUrl, engineId, hostname, relays, memberKey } = parsed.data;
    return Object.freeze({ dashboardUrl, engineId, hostname, relays: Object.freeze(relays), memberKey });
}

function parseRemoval(text: string): Removal | null {
    const parsed = StoredRemoval.safeParse(parseJson(text));
    if (!parsed.success) return null;
    const { engineId, dashboardUrl, removedAt } = parsed.data;
    return Object.freeze({ engineId, dashboardUrl, removedAt });
}

/**
 * `<dataDir>/registration.json`, mode 0600, written atomically and durably. Loading refuses a file that is not
 * private to the engine's user or does not match the strict schema, rather than registering again or guessing.
 */
export function createFsRegistrationStore(
    dataDir: string,
    options: { readonly uid?: number | null } = {},
): RegistrationStore {
    const uid = options.uid === undefined ? currentUid() : options.uid;
    const path = join(dataDir, REGISTRATION_FILE);
    const removalPath = join(dataDir, REMOVAL_FILE);

    async function readPrivate<T>(
        file: string,
        at: string,
        what: string,
        read: (text: string) => T | null,
    ): Promise<T | null> {
        const stats = await lstatOrNull(at);
        if (stats === null) return null;
        const problem = privacyProblem(stats, { label: file, path: at, kind: 'file' }, uid);
        if (problem !== null) throw new RegistrationStoreError(problem);
        if (stats.size > MAX_FILE_BYTES) throw new RegistrationStoreError(`${file} ${at} is too large`);
        const value = read(await readFile(at, 'utf8'));
        if (value === null) throw new RegistrationStoreError(`${file} ${at} is not a valid ${what}`);
        return value;
    }

    return {
        load: () => readPrivate(REGISTRATION_FILE, path, 'registration', parse),
        async save(registration) {
            const stored: z.input<typeof StoredRegistration> = {
                v: 1,
                ...registration,
                relays: [...registration.relays],
            };
            await replacePrivateFile(path, `${JSON.stringify(StoredRegistration.parse(stored), null, 4)}\n`);
        },
        loadRemoval: () => readPrivate(REMOVAL_FILE, removalPath, 'removal record', parseRemoval),
        async saveRemoval(removal) {
            const stored: z.input<typeof StoredRemoval> = { v: 1, ...removal };
            await replacePrivateFile(removalPath, `${JSON.stringify(StoredRemoval.parse(stored), null, 4)}\n`);
        },
        async forget() {
            // The registration first: a crash in between leaves a removal for a key that is gone, which nothing reads.
            await rm(path, { force: true });
            await rm(removalPath, { force: true });
            await syncDirectory(dataDir);
        },
    };
}
