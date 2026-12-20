import type { CapabilityRef, EngineApiClient, Permission } from '@ptbk/engine-api';
import { THEME_STORAGE_KEY } from '@ptbk/ui';
import type { PreferenceStorage, ThemePreference } from '@ptbk/ui';
import type { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { UserEvent } from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Mock } from 'vitest';

import { LOCALE_STORAGE_KEY } from '../app/locale-storage';
import { FEATURES } from '../app/features';
import { AppProviders } from '../app/providers';
import type { FeatureDefinition } from '../app/registry/feature';
import { createAppQueryClient } from '../app/query-client';
import { createAppRouter } from '../app/router';
import type { AppRouter } from '../app/router';
import type { OpenLiveChannel } from '../features/browser/live-channel';
import type { LiveBrowserWindows } from '../features/browser/live-browser-window';
import type { FrameDrawer } from '../features/browser/live-session';
import type { StepUpPopups } from '../features/step-up/step-up-popup';
import { createFakeLocation } from './fake-location';
import type { FakeLocation } from './fake-location';
import { createFakeMatchMedia } from './fake-match-media';
import type { FakeMatchMedia } from './fake-match-media';
import { createMemoryStorage } from './memory-storage';
import { createManualTicker } from './manual-ticker';
import type { ManualTicker } from './manual-ticker';
import { createTestEngineApi, TEST_NOW } from './test-engine-api';

export interface RenderWithProvidersOptions {
    /** The URL to start at; defaults to `/`. */
    readonly path?: string;
    /** The engine's origin, overriding the default test origin. */
    readonly origin?: string;
    /** The step-up's window; without it the step-up takes the full-page round trip, as with a blocked popup. */
    readonly popups?: StepUpPopups;
    /** Live browser channels, e.g. `inMemoryLiveChannels()` bound to the test's engine. */
    readonly openLiveChannel?: OpenLiveChannel;
    readonly liveBrowserWindows?: LiveBrowserWindows;
    /** Stands in for drawing live frames, which jsdom cannot decode. */
    readonly frameDrawer?: (canvas: HTMLCanvasElement) => FrameDrawer;
    /** Defaults to `createTestEngineApi()`. */
    readonly engineApi?: EngineApiClient;
    /** Stored before rendering, as if chosen on an earlier visit. */
    readonly locale?: 'en' | 'cs';
    /** Stored before rendering, as if chosen on an earlier visit. */
    readonly theme?: ThemePreference;
    /** Pass the `storage` of an earlier render to simulate a reload; defaults to a fresh, empty one. */
    readonly storage?: PreferenceStorage;
    /** Defaults to a system in light mode. */
    readonly media?: FakeMatchMedia;
    /** The signed-in member's permissions (default: all, as the owner); ignored when `engineApi` is given. */
    readonly permissions?: readonly Permission[];
    /** What `GET /engine` advertises (default: every known capability); ignored when `engineApi` is given. */
    readonly capabilities?: readonly CapabilityRef[];
    /** Replaces the registered features, e.g. with capability-gated fixtures. */
    readonly features?: readonly FeatureDefinition[];
    /** The browser's answer to the sign-out request; defaults to 200. */
    readonly fetch?: typeof fetch;
    /** The shared clock for live durations; defaults to a manual one stopped at `TEST_NOW`. */
    readonly ticker?: ManualTicker;
    /** The reader's time zone; defaults to `TEST_TIME_ZONE`. */
    readonly timeZone?: string;
    /** Records the tabs the app opens, e.g. the dashboard for "Report a problem". */
    readonly openTab?: (url: string) => void;
}

/** The browser's zone in tests, fixed so times read the same on every machine. */
export const TEST_TIME_ZONE = 'UTC';

export interface RenderedApp extends RenderResult {
    readonly router: AppRouter;
    readonly engineApi: EngineApiClient;
    readonly queryClient: QueryClient;
    /** Stands in for the full-page navigation to the engine's sign-in page. */
    readonly onUnauthenticated: Mock<() => void>;
    readonly user: UserEvent;
    readonly storage: PreferenceStorage;
    readonly media: FakeMatchMedia;
    /** Records full-page navigations (sign-out, step-up) instead of leaving the test page. */
    readonly location: FakeLocation;
    readonly fetch: Mock<typeof fetch>;
    readonly ticker: ManualTicker;
}

/** The whole app (router, query client, engine API context) on a memory history, as main.tsx composes it. */
export function renderWithProviders(options: RenderWithProvidersOptions = {}): RenderedApp {
    const engineApi =
        options.engineApi ??
        createTestEngineApi({
            ...(options.permissions === undefined
                ? {}
                : { member: { permissions: options.permissions, role: 'member' } }),
            ...(options.capabilities === undefined ? {} : { capabilities: options.capabilities }),
        });
    const storage = options.storage ?? createMemoryStorage();
    if (options.locale !== undefined) storage.setItem(LOCALE_STORAGE_KEY, options.locale);
    if (options.theme !== undefined) storage.setItem(THEME_STORAGE_KEY, options.theme);
    const media = options.media ?? createFakeMatchMedia();
    const onUnauthenticated = vi.fn<() => void>();
    const queryClient = createAppQueryClient({ onUnauthenticated });
    const router = createAppRouter(
        { engineApi, queryClient, features: options.features ?? FEATURES },
        { history: createMemoryHistory({ initialEntries: [options.path ?? '/'] }), matchMedia: media.matchMedia },
    );
    const location = createFakeLocation(options.path ?? '/', options.origin);
    const fetch = vi.fn<typeof globalThis.fetch>(
        options.fetch ?? (() => Promise.resolve(new Response(null, { status: 200 }))),
    );
    const user = userEvent.setup();
    const ticker = options.ticker ?? createManualTicker(TEST_NOW.getTime());
    const result = render(
        <AppProviders
            engineApi={engineApi}
            queryClient={queryClient}
            router={router}
            onUnauthenticated={onUnauthenticated}
            browser={{
                storage,
                matchMedia: media.matchMedia,
                location,
                fetch,
                timeZone: options.timeZone ?? TEST_TIME_ZONE,
                popups: options.popups,
                openLiveChannel: options.openLiveChannel,
                liveBrowserWindows: options.liveBrowserWindows,
                frameDrawer: options.frameDrawer,
                openTab: options.openTab,
            }}
            ticker={ticker}
        />,
    );
    return {
        ...result,
        router,
        engineApi,
        queryClient,
        onUnauthenticated,
        user,
        storage,
        media,
        location,
        fetch,
        ticker,
    };
}
