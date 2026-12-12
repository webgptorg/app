import { describe, expect, it, vi } from 'vitest';

import { fakeJpeg } from '../../testing/canvas';
import {
    decodeHandoffFragment,
    encodeHandoffFragment,
    FEEDBACK_MESSAGE_MAX,
    HANDOFF_MAX_LENGTH,
    pageAddress,
    prepareHandoff,
} from './handoff';
import type { FeedbackHandoff } from './handoff';
import type { JpegDataUrl, JpegEncoder } from './jpeg';

const ENGINE_ID = 'abcdefghijklmnopqrstuvwxyz';
const JPEG = fakeJpeg(4, 3, 0.85);

function handoff(overrides: Partial<FeedbackHandoff> = {}): FeedbackHandoff {
    return {
        v: 1,
        message: 'The run list is empty — again 🙃',
        screenshot: JPEG,
        page: 'https://abcdefghijklmnopqrstuvwxyz.ptbk.io/runs',
        engineId: ENGINE_ID,
        preparedAt: '2026-12-02T10:00:00.000Z',
        ...overrides,
    };
}

function fragmentOf(value: unknown): string {
    const json = JSON.stringify(value);
    const binary = String.fromCharCode(...new TextEncoder().encode(json));
    return `#r=${btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;
}

describe('the handoff fragment', () => {
    it('round-trips a report, text and screenshot alike', () => {
        const fragment = encodeHandoffFragment(handoff());
        expect(fragment).toMatch(/^#r=[A-Za-z0-9_-]+$/);
        expect(decodeHandoffFragment(fragment)).toEqual(handoff());
    });

    it('round-trips a report without a screenshot', () => {
        const rest = handoff();
        delete rest.screenshot;
        expect(decodeHandoffFragment(encodeHandoffFragment(rest))).toEqual(rest);
    });

    it.each([
        ['no fragment', ''],
        ['another parameter', '#x=abc'],
        ['a character outside base64url', '#r=abc+def'],
        ['an impossible base64 length', '#r=abcde'],
        ['bytes that are not UTF-8', `#r=${btoa('\xff\xfe').replaceAll('=', '')}`],
        ['text that is not JSON', `#r=${btoa('not json').replaceAll('=', '')}`],
        ['too long a fragment', `#r=${'A'.repeat(HANDOFF_MAX_LENGTH + 1)}`],
    ])('refuses %s', (_, fragment) => {
        expect(decodeHandoffFragment(fragment)).toBeNull();
    });

    it.each([
        ['another version', { v: 2 }],
        ['an unknown field', { senderEmail: 'mallory@example.test' }],
        ['a message over the cap', { message: 'x'.repeat(FEEDBACK_MESSAGE_MAX + 1) }],
        ['a PNG screenshot', { screenshot: 'data:image/png;base64,iVBORw0KGgo=' }],
        ['an SVG screenshot', { screenshot: 'data:image/svg+xml;base64,PHN2Zz4=' }],
        ['a "JPEG" whose bytes are not one', { screenshot: `data:image/jpeg;base64,${btoa('<svg onload=1>')}` }],
        ['a JPEG that is not canonical base64', { screenshot: 'data:image/jpeg;base64,/9j/4A' }],
        ['an empty JPEG', { screenshot: 'data:image/jpeg;base64,' }],
        ['an http page', { page: 'http://abcdefghijklmnopqrstuvwxyz.ptbk.io/runs' }],
        ['a javascript: page', { page: 'javascript:alert(1)' }],
        ['a page with a query', { page: 'https://abcdefghijklmnopqrstuvwxyz.ptbk.io/runs?token=secret' }],
        ['a page with an empty query', { page: 'https://abcdefghijklmnopqrstuvwxyz.ptbk.io/runs?' }],
        ['a page with a fragment', { page: 'https://abcdefghijklmnopqrstuvwxyz.ptbk.io/runs#code' }],
        ['a page with credentials', { page: 'https://user:pw@abcdefghijklmnopqrstuvwxyz.ptbk.io/runs' }],
        ['a page not written canonically', { page: 'https://ABCDEFGHIJKLMNOPQRSTUVWXYZ.ptbk.io/runs' }],
        ['a page that is no address', { page: 'runs' }],
        ['an engine ID in another format', { engineId: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' }],
        ['a time that is no time', { preparedAt: 'yesterday' }],
    ])('refuses %s', (_, overrides) => {
        expect(decodeHandoffFragment(fragmentOf({ ...handoff(), ...overrides }))).toBeNull();
    });

    it('refuses a fragment that is a JSON array or null', () => {
        expect(decodeHandoffFragment(fragmentOf([handoff()]))).toBeNull();
        expect(decodeHandoffFragment(fragmentOf(null))).toBeNull();
    });
});

describe('pageAddress', () => {
    it('keeps origin and path only', () => {
        const location = new URL('https://e.ptbk.io/agents/a1?tab=book#secret');
        expect(pageAddress(location)).toBe('https://e.ptbk.io/agents/a1');
    });
});

describe('prepareHandoff', () => {
    const report = {
        message: 'It broke',
        screenshot: { width: 4, height: 3, data: new Uint8ClampedArray(48) },
        page: 'https://abcdefghijklmnopqrstuvwxyz.ptbk.io/runs',
        engineId: ENGINE_ID,
        preparedAt: new Date('2026-12-02T10:00:00Z'),
    };

    it('opens /feedback on the dashboard origin with the report in the fragment', () => {
        const encode = vi.fn<JpegEncoder>(() => JPEG);
        const prepared = prepareHandoff('https://app.ptbk.io/some/path?x=1', report, encode);
        expect(prepared?.screenshotDropped).toBe(false);
        const url = new URL(prepared?.url ?? '');
        expect(`${url.origin}${url.pathname}${url.search}`).toBe('https://app.ptbk.io/feedback');
        expect(decodeHandoffFragment(url.hash)).toEqual({
            v: 1,
            message: 'It broke',
            screenshot: JPEG,
            page: report.page,
            engineId: ENGINE_ID,
            preparedAt: '2026-12-02T10:00:00.000Z',
        });
        expect(encode).toHaveBeenCalledWith(report.screenshot, 1, 0.85);
    });

    it('steps quality and size down until the fragment fits', () => {
        const big = `data:image/jpeg;base64,/9j/${'A'.repeat(HANDOFF_MAX_LENGTH)}` as JpegDataUrl;
        const encode = vi.fn<JpegEncoder>((_image, scale, quality) =>
            scale === 0.75 && quality === 0.45 ? JPEG : big,
        );
        const prepared = prepareHandoff('https://app.ptbk.io', report, encode);
        expect(encode).toHaveBeenCalledTimes(5);
        expect(decodeHandoffFragment(new URL(prepared?.url ?? '').hash)?.screenshot).toBe(JPEG);
        expect(prepared?.url.length).toBeLessThan(HANDOFF_MAX_LENGTH);
    });

    it('drops the screenshot, and says so, when nothing fits', () => {
        const big = `data:image/jpeg;base64,/9j/${'A'.repeat(HANDOFF_MAX_LENGTH)}` as JpegDataUrl;
        const prepared = prepareHandoff('https://app.ptbk.io', report, () => big);
        expect(prepared?.screenshotDropped).toBe(true);
        expect(decodeHandoffFragment(new URL(prepared?.url ?? '').hash)?.screenshot).toBeUndefined();
    });

    it('sends no screenshot when there is none, and caps the message', () => {
        const encode = vi.fn<JpegEncoder>(() => JPEG);
        const prepared = prepareHandoff(
            'https://app.ptbk.io',
            { ...report, screenshot: null, message: 'y'.repeat(FEEDBACK_MESSAGE_MAX + 10) },
            encode,
        );
        expect(encode).not.toHaveBeenCalled();
        expect(prepared?.screenshotDropped).toBe(false);
        expect(decodeHandoffFragment(new URL(prepared?.url ?? '').hash)?.message).toHaveLength(FEEDBACK_MESSAGE_MAX);
    });

    it('refuses what the dashboard would refuse', () => {
        const bare = { ...report, screenshot: null };
        expect(prepareHandoff('https://app.ptbk.io', { ...bare, page: 'http://localhost:5173/runs' })).toBeNull();
        expect(prepareHandoff('https://app.ptbk.io', { ...bare, engineId: 'not-an-engine' })).toBeNull();
    });

    it('refuses a dashboard that is not https', () => {
        expect(prepareHandoff('http://app.ptbk.io', report)).toBeNull();
        expect(prepareHandoff('javascript:alert(1)', report)).toBeNull();
        expect(prepareHandoff('not a url', report)).toBeNull();
    });
});
