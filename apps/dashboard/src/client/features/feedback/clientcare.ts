import type { JpegDataUrl } from '@ptbk/ui';

/**
 * The JSON clientcare takes from ucho (`FeedbackPayload` in ucho-js 0.4), written out here so support keeps its
 * workflow without the widget. Only what is listed is sent.
 */
export interface ClientcarePayload {
    readonly message: string;
    readonly screenshot?: JpegDataUrl;
    readonly metadata: {
        readonly userAgent: string;
        readonly browserInfo: BrowserInfo;
        readonly networkInfo: NetworkInfo;
        readonly locationInfo: {
            readonly url: string;
            readonly origin: string;
            readonly pathname: string;
            readonly searchParams: Readonly<Record<string, string>>;
            readonly referrer: string;
        };
        readonly timeInfo: { readonly timezone: string; readonly localDateTime: string };
        /** Always empty: nothing filters what an app logs, so no console line is ever sent. */
        readonly console: readonly never[];
    };
    readonly customInputs: Readonly<Record<string, string>>;
}

export interface BrowserInfo {
    readonly width: number;
    readonly height: number;
    readonly screenWidth: number;
    readonly screenHeight: number;
    readonly language: string;
    readonly languages: readonly string[];
    readonly doNotTrack: string | null;
    readonly cookiesEnabled: boolean;
    readonly hardwareConcurrency: number;
    readonly deviceMemory?: number;
    readonly maxTouchPoints: number;
    readonly colorDepth: number;
    readonly pixelRatio: number;
    readonly availableWidth: number;
    readonly availableHeight: number;
}

export interface NetworkInfo {
    readonly effectiveType?: string;
    readonly downlink?: number;
    readonly rtt?: number;
    readonly saveData?: boolean;
}

/** The device, as support needs it to reproduce a layout problem; no page content, storage or history. */
export interface BrowserEnvironment {
    readonly userAgent: string;
    readonly browserInfo: BrowserInfo;
    readonly networkInfo: NetworkInfo;
    readonly timeInfo: { readonly timezone: string; readonly localDateTime: string };
}

/** Who sent the report, always from the dashboard session; a report handed over from a project names nobody. */
export interface FeedbackSender {
    readonly email: string;
    readonly userId: string;
    readonly orgId: string;
}

export type FeedbackSource =
    | { readonly kind: 'dashboard' }
    | {
          readonly kind: 'project';
          readonly engineId: string;
          /** Whether the sender's active organization holds the project; a forged link usually names one it does not. */
          readonly inAccount: boolean;
      };

export interface FeedbackInput {
    readonly message: string;
    readonly screenshot: JpegDataUrl | null;
    /** Origin and path only. */
    readonly page: string;
    readonly source: FeedbackSource;
    readonly sender: FeedbackSender;
    readonly environment: BrowserEnvironment;
}

/**
 * The sender goes after the message, not before: clientcare titles the task with the message's first characters.
 * The page keeps origin and path only, and the referrer is never sent.
 */
export function clientcarePayload(input: FeedbackInput): ClientcarePayload {
    const { sender, source } = input;
    const page = new URL(input.page);
    const from = source.kind === 'dashboard' ? '[dashboard]' : `[project ${source.engineId}]`;
    return {
        message: `${input.message}\n\n— ${from} ${sender.email} · user ${sender.userId} · org ${sender.orgId}`,
        ...(input.screenshot === null ? {} : { screenshot: input.screenshot }),
        metadata: {
            ...input.environment,
            locationInfo: {
                url: `${page.origin}${page.pathname}`,
                origin: page.origin,
                pathname: page.pathname,
                searchParams: {},
                referrer: '',
            },
            console: [],
        },
        customInputs: {
            source: source.kind,
            ...(source.kind === 'project'
                ? { engineId: source.engineId, engineInAccount: source.inAccount ? 'yes' : 'no' }
                : {}),
            senderEmail: sender.email,
            senderUserId: sender.userId,
            senderOrgId: sender.orgId,
        },
    };
}

interface NavigatorExtras {
    readonly deviceMemory?: number;
    readonly connection?: NetworkInfo;
}

export function browserEnvironment(win: Window, now: Date): BrowserEnvironment {
    const nav = win.navigator as Navigator & NavigatorExtras;
    const connection = nav.connection;
    return {
        userAgent: nav.userAgent,
        browserInfo: {
            width: win.innerWidth,
            height: win.innerHeight,
            screenWidth: win.screen.width,
            screenHeight: win.screen.height,
            language: nav.language,
            languages: [...nav.languages],
            doNotTrack: nav.doNotTrack,
            cookiesEnabled: nav.cookieEnabled,
            hardwareConcurrency: nav.hardwareConcurrency,
            ...(nav.deviceMemory === undefined ? {} : { deviceMemory: nav.deviceMemory }),
            maxTouchPoints: nav.maxTouchPoints,
            colorDepth: win.screen.colorDepth,
            pixelRatio: win.devicePixelRatio,
            availableWidth: win.screen.availWidth,
            availableHeight: win.screen.availHeight,
        },
        networkInfo:
            connection === undefined
                ? {}
                : {
                      ...(connection.effectiveType === undefined ? {} : { effectiveType: connection.effectiveType }),
                      ...(connection.downlink === undefined ? {} : { downlink: connection.downlink }),
                      ...(connection.rtt === undefined ? {} : { rtt: connection.rtt }),
                      ...(connection.saveData === undefined ? {} : { saveData: connection.saveData }),
                  },
        timeInfo: {
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            localDateTime: now.toLocaleString('sv-SE').replace(' ', 'T'),
        },
    };
}

/**
 * Posts from this browser tab straight to clientcare: our Worker, D1 and logs never see a report. No cookies or
 * referrer go along; a refusal or network failure rejects, so the page keeps the report and says so.
 */
export async function sendToClientcare(
    endpoint: string,
    payload: ClientcarePayload,
    fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<void> {
    const response = await fetchImpl(endpoint, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!response.ok) {
        throw new Error(`clientcare answered ${String(response.status)}`);
    }
}
