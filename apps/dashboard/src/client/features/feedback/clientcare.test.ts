import { describe, expect, it, vi } from 'vitest';

import { browserEnvironment, clientcarePayload, sendToClientcare } from './clientcare';
import type { BrowserEnvironment, FeedbackInput } from './clientcare';
import { configuredFeedbackEndpoint, feedbackEndpoint } from './feedback-gate';

const PROJECT = 'promptbook';
const ENDPOINT = `https://clientcare.contember.com/ucho/project/${PROJECT}/task`;
const SENDER = { email: 'ada@example.test', userId: 'aaaaaaaaaaaaaaaaaaaaaaaaaa', orgId: 'bbbbbbbbbbbbbbbbbbbbbbbbbb' };
const ENVIRONMENT: BrowserEnvironment = {
    userAgent: 'test',
    browserInfo: {
        width: 1280,
        height: 800,
        screenWidth: 1440,
        screenHeight: 900,
        language: 'en',
        languages: ['en'],
        doNotTrack: null,
        cookiesEnabled: true,
        hardwareConcurrency: 8,
        maxTouchPoints: 0,
        colorDepth: 24,
        pixelRatio: 2,
        availableWidth: 1440,
        availableHeight: 875,
    },
    networkInfo: {},
    timeInfo: { timezone: 'Europe/Prague', localDateTime: '2026-12-02T12:00:00' },
};

function input(overrides: Partial<FeedbackInput> = {}): FeedbackInput {
    return {
        message: 'The engine list is slow',
        screenshot: 'data:image/jpeg;base64,/9j/AAAA',
        page: 'https://app.ptbk.io/engines',
        source: { kind: 'dashboard' },
        sender: SENDER,
        environment: ENVIRONMENT,
        ...overrides,
    };
}

describe('feedbackEndpoint', () => {
    it('builds the clientcare task URL from a project slug', () => {
        expect(feedbackEndpoint(PROJECT)).toBe(ENDPOINT);
    });

    it('gives no endpoint without a project slug or with a malformed one', () => {
        expect(feedbackEndpoint(undefined)).toBeNull();
        expect(feedbackEndpoint('')).toBeNull();
        expect(feedbackEndpoint('Promptbook')).toBeNull();
        expect(feedbackEndpoint(`${PROJECT}/../../admin`)).toBeNull();
        expect(feedbackEndpoint('../admin')).toBeNull();
        expect(feedbackEndpoint(`${PROJECT}?x=1`)).toBeNull();
        expect(feedbackEndpoint('-promptbook')).toBeNull();
        expect(feedbackEndpoint('a'.repeat(65))).toBeNull();
    });

    it('reads the build variable when asked', () => {
        vi.stubEnv('VITE_UCHO_PROJECT', PROJECT);
        expect(configuredFeedbackEndpoint()).toBe(ENDPOINT);
        vi.stubEnv('VITE_UCHO_PROJECT', '');
        expect(configuredFeedbackEndpoint()).toBeNull();
        vi.unstubAllEnvs();
    });
});

describe('clientcarePayload', () => {
    it('signs a dashboard report with the session, after the message and as custom inputs', () => {
        const payload = clientcarePayload(input());
        expect(payload.message).toBe(
            'The engine list is slow\n\n— [dashboard] ada@example.test · user aaaaaaaaaaaaaaaaaaaaaaaaaa · org bbbbbbbbbbbbbbbbbbbbbbbbbb',
        );
        expect(payload.customInputs).toEqual({
            source: 'dashboard',
            senderEmail: SENDER.email,
            senderUserId: SENDER.userId,
            senderOrgId: SENDER.orgId,
        });
        expect(payload.screenshot).toBe('data:image/jpeg;base64,/9j/AAAA');
        expect(payload.metadata.userAgent).toBe('test');
    });

    it('names the project and whether it is in the account', () => {
        const payload = clientcarePayload(
            input({
                source: { kind: 'project', engineId: 'k3v6xq2mfz4pd7h5wn2rbtcayu', inAccount: false },
                page: 'https://k3v6xq2mfz4pd7h5wn2rbtcayu.ptbk.io/runs',
            }),
        );
        expect(payload.message).toContain('— [project k3v6xq2mfz4pd7h5wn2rbtcayu] ada@example.test');
        expect(payload.customInputs).toMatchObject({
            source: 'project',
            engineId: 'k3v6xq2mfz4pd7h5wn2rbtcayu',
            engineInAccount: 'no',
        });
        expect(payload.metadata.locationInfo).toEqual({
            url: 'https://k3v6xq2mfz4pd7h5wn2rbtcayu.ptbk.io/runs',
            origin: 'https://k3v6xq2mfz4pd7h5wn2rbtcayu.ptbk.io',
            pathname: '/runs',
            searchParams: {},
            referrer: '',
        });
        expect(
            clientcarePayload(input({ source: { kind: 'project', engineId: 'x', inAccount: true } })).customInputs,
        ).toMatchObject({ engineInAccount: 'yes' });
    });

    it('never sends a query, fragment, referrer or console line', () => {
        const payload = clientcarePayload(input({ page: 'https://app.ptbk.io/engines/new?code=ABCD-1234#LINK-5678' }));
        expect(payload.metadata.locationInfo.url).toBe('https://app.ptbk.io/engines/new');
        expect(payload.metadata.console).toEqual([]);
        expect(JSON.stringify(payload)).not.toMatch(/ABCD-1234|LINK-5678/);
    });

    it('leaves the screenshot out when there is none', () => {
        expect('screenshot' in clientcarePayload(input({ screenshot: null }))).toBe(false);
    });
});

describe('browserEnvironment', () => {
    it('describes the device and nothing on the page', () => {
        const fakeWindow = (navigatorExtras: Record<string, unknown>) =>
            ({
                innerWidth: 1000,
                innerHeight: 700,
                devicePixelRatio: 1.5,
                screen: { width: 1920, height: 1080, colorDepth: 30, availWidth: 1920, availHeight: 1040 },
                navigator: {
                    userAgent: 'UA',
                    language: 'cs',
                    languages: ['cs', 'en'],
                    doNotTrack: '1',
                    cookieEnabled: true,
                    hardwareConcurrency: 4,
                    maxTouchPoints: 5,
                    ...navigatorExtras,
                },
            }) as unknown as Window;
        const environment = browserEnvironment(
            fakeWindow({
                deviceMemory: 8,
                connection: { effectiveType: '4g', downlink: 10, rtt: 50, saveData: false },
            }),
            new Date(2026, 11, 2, 9, 5, 7),
        );
        expect(environment.browserInfo).toMatchObject({
            width: 1000,
            screenWidth: 1920,
            deviceMemory: 8,
            pixelRatio: 1.5,
        });
        expect(environment.networkInfo).toEqual({ effectiveType: '4g', downlink: 10, rtt: 50, saveData: false });
        expect(environment.timeInfo.localDateTime).toBe('2026-12-02T09:05:07');

        const bare = browserEnvironment(fakeWindow({ connection: {} }), new Date());
        expect('deviceMemory' in bare.browserInfo).toBe(false);
        expect(bare.networkInfo).toEqual({});
        expect(browserEnvironment(fakeWindow({}), new Date()).networkInfo).toEqual({});
    });
});

describe('sendToClientcare', () => {
    it('posts JSON without cookies or referrer', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
        const payload = clientcarePayload(input());
        await sendToClientcare(ENDPOINT, payload, fetchMock);
        const [url, init] = fetchMock.mock.calls[0] ?? [];
        expect(url).toBe(ENDPOINT);
        expect(init).toMatchObject({ method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer' });
        expect(JSON.parse(init?.body as string)).toEqual(JSON.parse(JSON.stringify(payload)));
    });

    it('rejects when clientcare refuses', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('no', { status: 413 }));
        await expect(sendToClientcare(ENDPOINT, clientcarePayload(input()), fetchMock)).rejects.toThrow('413');
    });
});
