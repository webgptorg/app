import type { PreferenceStorage } from '@ptbk/ui';
import { createContext, use } from 'react';
import type { ReactNode } from 'react';

import type { OpenLiveChannel } from '../features/browser/live-channel';
import type { FrameDrawer } from '../features/browser/live-session';
import type { LiveBrowserWindows } from '../features/browser/live-browser-window';
import type { StepUpPopups } from '../features/step-up/step-up-popup';
import type { VoiceMedia } from '../features/voice/voice-media';
import type { BrowserLocation } from './sign-in-redirect';
import type { ThemeMatchMedia } from './theme';

/** The browser APIs components reach for, injected at the composition root so tests can stand in for them. */
export interface AppBrowser {
    /** Preferences (theme, language, sidebar); `undefined` when the browser refuses storage. */
    readonly storage: PreferenceStorage | undefined;
    readonly matchMedia: ThemeMatchMedia;
    /** For full-page navigations to the engine's gateway pages (sign-in, sign-out, step-up). */
    readonly location: BrowserLocation;
    readonly fetch: typeof fetch;
    /** The reader's IANA time zone, which every time on screen is shown in unless a schedule names its own. */
    readonly timeZone: string;
    /** The step-up's small window; without it the step-up takes the full-page round trip. */
    readonly popups?: StepUpPopups | undefined;
    /** Live browser channels; without it, a WebSocket to `location.origin` (tests bind the in-memory engine). */
    readonly openLiveChannel?: OpenLiveChannel | undefined;
    /** Dedicated engine-origin windows for the live browser. */
    readonly liveBrowserWindows?: LiveBrowserWindows | undefined;
    /** Window capability used only when the lazily loaded live browser requests it. */
    readonly windowScope?: Window | undefined;
    /** How live frames reach the page; without it, `createImageBitmap` onto the viewer's canvas. */
    readonly frameDrawer?: ((canvas: HTMLCanvasElement) => FrameDrawer) | undefined;
    /** Microphone, recorder and audio output for voice; without it, the window's own. */
    readonly voiceMedia?: VoiceMedia | undefined;
    /** Opens a URL in a new tab with no opener and no referrer; without it, `window.open`. */
    readonly openTab?: ((url: string) => void) | undefined;
}

const BrowserContext = createContext<AppBrowser | null>(null);

export function BrowserProvider({ browser, children }: { readonly browser: AppBrowser; readonly children: ReactNode }) {
    return <BrowserContext value={browser}>{children}</BrowserContext>;
}

export function useBrowser(): AppBrowser {
    const browser = use(BrowserContext);
    if (browser === null) throw new Error('useBrowser() needs a <BrowserProvider> above it');
    return browser;
}
