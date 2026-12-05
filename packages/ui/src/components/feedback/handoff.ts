import { z } from 'zod';

import { encodeJpeg, encodeJpegToFit, jpegBytes } from './jpeg';
import type { JpegEncoder } from './jpeg';
import type { RasterImage } from './raster';

/**
 * A report prepared in a project's UI and handed to the dashboard through a URL fragment (ADR 0030), which the browser
 * never sends to any server. engine-ui writes it and the dashboard reads it; both live in this package so they cannot
 * drift apart. It carries no identity: the dashboard takes the sender from its own session.
 */
export const FEEDBACK_PATH = '/feedback';
const FRAGMENT_PREFIX = '#r=';
/** Characters of the fragment's value; Chromium takes URLs up to 2 MB, and a report needs far less. */
export const HANDOFF_MAX_LENGTH = 1_000_000;
export const FEEDBACK_MESSAGE_MAX = 5000;
const PAGE_MAX = 2048;
/** `deriveEngineId`'s format (26 lowercase base32 characters); this package imports no contract package. */
const ENGINE_ID = /^[a-z2-7]{26}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const SCREENSHOT_KEY_OVERHEAD = ',"screenshot":""'.length;

/** An https address with no credentials, query or fragment, which could carry tokens; written as origin and path. */
function isPlainHttpsPage(value: string): boolean {
    if (!URL.canParse(value) || value.includes('?') || value.includes('#')) return false;
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '' && url.href === value;
}

export const feedbackHandoffSchema = z.strictObject({
    v: z.literal(1),
    message: z.string().max(FEEDBACK_MESSAGE_MAX),
    screenshot: z
        .string()
        .max(HANDOFF_MAX_LENGTH)
        .refine((value) => jpegBytes(value) !== null, 'not a JPEG data URL')
        .optional(),
    page: z.string().max(PAGE_MAX).refine(isPlainHttpsPage, 'not an https page address'),
    engineId: z.string().regex(ENGINE_ID),
    preparedAt: z.iso.datetime(),
});
export type FeedbackHandoff = z.infer<typeof feedbackHandoffSchema>;

/** Origin and path only: a query or fragment can carry one-time codes and tokens. */
export function pageAddress(location: Pick<Location, 'origin' | 'pathname'>): string {
    return `${location.origin}${location.pathname}`;
}

function toBase64Url(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    // Chunked: spreading a megabyte into one call would overflow the argument limit.
    for (let start = 0; start < bytes.length; start += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
    }
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): string | null {
    if (!BASE64URL.test(value) || value.length % 4 === 1) return null;
    const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return null;
    }
}

export function encodeHandoffFragment(handoff: FeedbackHandoff): string {
    return `${FRAGMENT_PREFIX}${toBase64Url(JSON.stringify(handoff))}`;
}

/**
 * The report in a `#r=…` fragment, or null for anything else: a missing or oversized fragment, broken encoding,
 * invalid JSON, or anything the strict schema refuses (unknown fields, another version, a non-JPEG screenshot).
 */
export function decodeHandoffFragment(fragment: string): FeedbackHandoff | null {
    if (!fragment.startsWith(FRAGMENT_PREFIX)) return null;
    const value = fragment.slice(FRAGMENT_PREFIX.length);
    if (value.length > HANDOFF_MAX_LENGTH) return null;
    const json = fromBase64Url(value);
    if (json === null) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch {
        return null;
    }
    const result = feedbackHandoffSchema.safeParse(parsed);
    return result.success ? result.data : null;
}

export interface PreparedHandoff {
    readonly url: string;
    /** True when the screenshot could not be made small enough and was left out; say so before opening the URL. */
    readonly screenshotDropped: boolean;
}

/**
 * The dashboard URL that carries a report, with the screenshot stepped down in quality and size until the fragment
 * fits {@link HANDOFF_MAX_LENGTH}, and left out if it never does. Null unless `dashboardUrl` is https and the report
 * passes the schema the dashboard reads it with (an https page, an engine ID in its format).
 */
export function prepareHandoff(
    dashboardUrl: string,
    report: {
        readonly message: string;
        readonly screenshot: RasterImage | null;
        readonly page: string;
        readonly engineId: string;
        readonly preparedAt: Date;
    },
    encode: JpegEncoder = encodeJpeg,
): PreparedHandoff | null {
    if (!URL.canParse(dashboardUrl)) return null;
    const dashboard = new URL(dashboardUrl);
    if (dashboard.protocol !== 'https:') return null;
    const base: FeedbackHandoff = {
        v: 1,
        message: report.message.slice(0, FEEDBACK_MESSAGE_MAX),
        page: report.page,
        engineId: report.engineId,
        preparedAt: report.preparedAt.toISOString(),
    };
    // base64url turns 3 bytes into 4 characters; the data URL is ASCII, so its length is its size in the JSON.
    const jsonBudget = Math.floor((HANDOFF_MAX_LENGTH * 3) / 4);
    const screenshotBudget =
        jsonBudget - new TextEncoder().encode(JSON.stringify(base)).length - SCREENSHOT_KEY_OVERHEAD;
    const screenshot =
        report.screenshot === null || screenshotBudget <= 0
            ? null
            : encodeJpegToFit(report.screenshot, screenshotBudget, encode);
    const handoff = screenshot === null ? base : { ...base, screenshot };
    // The dashboard parses with the same schema; refusing here beats a link that opens to "nothing to review".
    if (!feedbackHandoffSchema.safeParse(handoff).success) return null;
    return {
        url: `${dashboard.origin}${FEEDBACK_PATH}${encodeHandoffFragment(handoff)}`,
        screenshotDropped: report.screenshot !== null && screenshot === null,
    };
}
