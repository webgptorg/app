import { z } from 'zod';

import { readBoundedJson } from './read-bounded-json';
import {
    LicenseLookupError,
    licenseLabelSchema,
    licenseSnapshotSchema,
    manageUrlSchema,
    WEBSITE_LICENSE_STATUSES,
    type WebsiteLicense,
    type WebsiteLicenseApi,
} from '../../domain/licensing/license-contract';

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 512 * 1024;
const LICENSES_PATH = '/api/v1/licenses';

/** `POST /api/v1/licenses`'s answer, read tolerantly: known fields validated, unknown ones dropped. */
function emailLookupSchema(websiteOrigin: string) {
    return z.object({
        schemaVersion: z.literal(1),
        status: z.enum(WEBSITE_LICENSE_STATUSES),
        /** Czech presentation text, never an identifier; the SPA decides where it can be shown. */
        display: z.object({ label: licenseLabelSchema }),
        manageUrl: manageUrlSchema(websiteOrigin),
        generatedAt: z.iso.datetime({ offset: true }),
        refreshAfterSeconds: z.number().int().min(60).max(86400),
        enforcement: z.literal('advisory'),
        snapshot: licenseSnapshotSchema(websiteOrigin).nullable(),
    });
}

/**
 * The website's licence API (its OpenAPI, `/api/openapi.json`) over HTTP, the one place it plugs in
 * (website-licensing.md, "Where the website plugs in"); the cache, the checks and the screens only see the port.
 * A linked subject reads `GET /api/v1/licenses?subject=`, the bare snapshot without status or plan name; an owner's
 * address reads `POST /api/v1/licenses`, the overview with both. Anything but a valid 200 rejects, 429 and 503
 * included, so the reader keeps its last answer instead of reading an outage as "no licence".
 */
export function createWebsiteLicenseHttpApi(deps: {
    /** `WEBSITE_ORIGIN`: staging may talk to a staging website. */
    readonly websiteOrigin: string;
    readonly secret: string;
    readonly fetch: typeof fetch;
}): WebsiteLicenseApi {
    const snapshotSchema = licenseSnapshotSchema(deps.websiteOrigin);
    const lookupSchema = emailLookupSchema(deps.websiteOrigin);

    async function call(url: string, init: RequestInit, signal: AbortSignal): Promise<unknown> {
        let response: Response;
        try {
            response = await deps.fetch(url, {
                ...init,
                // Workers reject `redirect: 'error'`; a 3xx under `manual` is simply not ok.
                redirect: 'manual',
                cache: 'no-store',
                signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
            });
        } catch {
            throw new LicenseLookupError('network');
        }
        if (response.status !== 200) {
            await response.body?.cancel();
            throw new LicenseLookupError(String(response.status));
        }
        try {
            return await readBoundedJson(response, MAX_BYTES);
        } catch {
            throw new LicenseLookupError('invalid');
        }
    }

    function parsed<T>(schema: z.ZodType<T>, body: unknown): T {
        const result = schema.safeParse(body);
        if (!result.success) throw new LicenseLookupError('invalid');
        return result.data;
    }

    return {
        async lookup(account, signal): Promise<WebsiteLicense> {
            const authorization = `Bearer ${deps.secret}`;
            if ('subject' in account) {
                const url = `${deps.websiteOrigin}${LICENSES_PATH}?subject=${encodeURIComponent(account.subject)}`;
                const snapshot = parsed(snapshotSchema, await call(url, { headers: { authorization } }, signal));
                const { generatedAt, refreshAfterSeconds, manageUrl } = snapshot;
                return { status: null, label: null, generatedAt, refreshAfterSeconds, manageUrl, snapshot };
            }
            const body = await call(
                `${deps.websiteOrigin}${LICENSES_PATH}`,
                {
                    method: 'POST',
                    headers: { authorization, 'content-type': 'application/json' },
                    body: JSON.stringify({ email: account.email }),
                },
                signal,
            );
            const answer = parsed(lookupSchema, body);
            return {
                status: answer.status,
                label: answer.display.label,
                generatedAt: answer.generatedAt,
                refreshAfterSeconds: answer.refreshAfterSeconds,
                manageUrl: answer.manageUrl,
                snapshot: answer.snapshot,
            };
        },
    };
}
