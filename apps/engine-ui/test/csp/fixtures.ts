import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import AxeBuilder from '@axe-core/playwright';
import { ENGINE_UI_CSP } from '@ptbk/engine-api';
import { test as base, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import type { CspViolation } from '../../src/security/csp-violation-listener.ts';
import { routeFakeEngineApi } from './fake-engine-api.ts';

export { expect };

const NARROW_VIEWPORT = { width: 360, height: 740 } as const;
const MAX_LAYOUT_SHIFT = 0.1;

/** Everything `visit()` observed; `expectCleanPage()` holds it to the bar every engine-ui route must meet. */
export interface PageReport {
    /** Recorded by the bundle's own listener into `window.__ptbkCspViolations`. */
    readonly cspViolations: readonly CspViolation[];
    /** Console errors, including the browser's CSP and Trusted Types reports (also those before the bundle runs). */
    readonly consoleErrors: readonly string[];
    readonly pageErrors: readonly string[];
    /** Requests to anything but the page's own origin. */
    readonly foreignRequests: readonly string[];
    /** axe-core violations of serious or critical impact. */
    readonly axeViolations: readonly string[];
    /** How far the page scrolls sideways at 360 × 740; 0 when it fits. */
    readonly overflowPx: number;
    /** The same at the desktop viewport (1280 px wide). */
    readonly wideOverflowPx: number;
    /** Cumulative layout shift after load. */
    readonly layoutShift: number;
    /** What moved in each shift, so a CI failure names its cause without a trace. */
    readonly layoutShifts: readonly string[];
}

export function expectCleanPage(report: PageReport): void {
    expect.soft(report.cspViolations, 'CSP violations').toEqual([]);
    expect.soft(report.consoleErrors, 'console errors').toEqual([]);
    expect.soft(report.pageErrors, 'uncaught page errors').toEqual([]);
    expect.soft(report.foreignRequests, 'requests to other origins').toEqual([]);
    expect.soft(report.axeViolations, 'serious or critical axe violations').toEqual([]);
    expect.soft(report.overflowPx, 'horizontal overflow at 360 px').toBeLessThanOrEqual(0);
    expect.soft(report.wideOverflowPx, 'horizontal overflow at 1280 px').toBeLessThanOrEqual(0);
    expect
        .soft(report.layoutShift, `cumulative layout shift:\n${report.layoutShifts.join('\n')}`)
        .toBeLessThan(MAX_LAYOUT_SHIFT);
}

interface Fixtures {
    /** Loads `path`, waits for the app to settle and reports what it observed. */
    visit: (path: string) => Promise<PageReport>;
    /** Serves `html` at `path` under the engine's CSP, for negative tests that must make `visit()` fail. */
    serveFixturePage: (path: string, html: string) => Promise<void>;
}

const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');

/** The built index.html, to derive fixture pages that load the real bundle. */
export function readBuiltIndexHtml(): Promise<string> {
    return readFile(join(distDir, 'index.html'), 'utf8');
}

export const test = base.extend<Fixtures>({
    page: async ({ page }, use) => {
        await routeFakeEngineApi(page);
        // Preview serves the signed static bundle alone, not the engine's project-specific manifest.
        await page.route(
            (url) => url.pathname === '/manifest.webmanifest',
            (route) =>
                route.fulfill({
                    contentType: 'application/manifest+json',
                    json: {
                        id: '/',
                        name: 'Test project',
                        short_name: 'Test project',
                        start_url: '/',
                        scope: '/',
                        display: 'fullscreen',
                    },
                }),
        );
        // Defined before any page script runs; the bundle's listener appends to it (csp-violation-listener.ts).
        await page.addInitScript(() => {
            window.__ptbkCspViolations = [];
        });
        await page.addInitScript(recordLayoutShifts);
        await use(page);
    },

    serveFixturePage: async ({ page }, use) => {
        await use(async (path, html) => {
            await page.route(
                (url) => `${url.pathname}${url.search}` === path,
                (route) =>
                    route.fulfill({
                        status: 200,
                        contentType: 'text/html',
                        headers: { 'content-security-policy': ENGINE_UI_CSP },
                        body: html,
                    }),
            );
        });
    },

    visit: async ({ page, baseURL }, use) => {
        const origin = new URL(baseURL ?? '').origin;
        const consoleErrors: string[] = [];
        const pageErrors: string[] = [];
        const foreignRequests: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error') consoleErrors.push(message.text());
        });
        page.on('pageerror', (error) => pageErrors.push(error.message));
        page.on('request', (request) => {
            if (new URL(request.url()).origin !== origin) foreignRequests.push(request.url());
        });

        await use(async (path) => {
            const response = await page.goto(path);
            expect(response?.headers()['content-security-policy'], 'served under the engine CSP').toBe(ENGINE_UI_CSP);
            await page.waitForLoadState('networkidle');
            // Read before axe runs: axe is test tooling injected over CDP, not part of the bundle.
            const cspViolations = await page.evaluate(() => window.__ptbkCspViolations ?? []);
            const { layoutShift, layoutShifts } = await measureLayoutShift(page);
            const axe = await new AxeBuilder({ page }).analyze();
            const axeViolations = axe.violations
                .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
                .map(
                    (violation) =>
                        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
                );
            const wideOverflowPx = await page.evaluate(
                () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            );
            const overflowPx = await measureOverflow(page);
            return {
                cspViolations,
                consoleErrors: [...consoleErrors],
                pageErrors: [...pageErrors],
                foreignRequests: [...foreignRequests],
                axeViolations,
                overflowPx,
                wideOverflowPx,
                layoutShift,
                layoutShifts,
            };
        });
    },
});

interface RecordedLayoutShift {
    readonly value: number;
    /** What moved, from where to where. */
    readonly text: string;
}

declare global {
    interface Window {
        /** Every layout shift of this document so far, recorded by `recordLayoutShifts`. */
        __ptbkLayoutShifts?: () => readonly RecordedLayoutShift[];
    }
}

/**
 * Runs in the page before its own scripts. Recorded as they happen: an observer started at the end gets the earlier
 * entries in a task of its own, which may or may not have run when it is asked, so shifts went unnoticed by chance.
 */
function recordLayoutShifts(): void {
    interface LayoutShift extends PerformanceEntry {
        readonly value: number;
        readonly hadRecentInput: boolean;
        readonly sources: readonly {
            readonly node: Node | null;
            readonly previousRect: DOMRectReadOnly;
            readonly currentRect: DOMRectReadOnly;
        }[];
    }
    const rect = ({ x, y, width, height }: DOMRectReadOnly) =>
        `${x.toFixed(0)},${y.toFixed(0)} ${width.toFixed(0)}×${height.toFixed(0)}`;
    const describe = (node: Node | null) => {
        const element = node instanceof Element ? node : (node?.parentElement ?? null);
        if (element === null) return 'a removed node';
        const label = element.textContent.trim().slice(0, 40);
        return `<${element.tagName.toLowerCase()} class="${element.getAttribute('class') ?? ''}"> "${label}"`;
    };
    const shifts: RecordedLayoutShift[] = [];
    const record = (entries: PerformanceEntryList) => {
        for (const { value, startTime, hadRecentInput, sources } of entries as LayoutShift[]) {
            if (hadRecentInput) continue;
            const moved = sources.map(
                ({ node, previousRect, currentRect }) =>
                    `${describe(node)} ${rect(previousRect)} → ${rect(currentRect)}`,
            );
            shifts.push({ value, text: `${value.toFixed(3)} at ${startTime.toFixed(0)} ms: ${moved.join('; ')}` });
        }
    };
    const observer = new PerformanceObserver((list) => {
        record(list.getEntries());
    });
    observer.observe({ type: 'layout-shift', buffered: true });
    window.__ptbkLayoutShifts = () => {
        record(observer.takeRecords());
        return shifts;
    };
}

async function measureLayoutShift(page: Page): Promise<Pick<PageReport, 'layoutShift' | 'layoutShifts'>> {
    const shifts = await page.evaluate(
        () =>
            new Promise<readonly RecordedLayoutShift[] | undefined>((resolve) => {
                // One frame lets late shifts in too.
                requestAnimationFrame(() => {
                    resolve(window.__ptbkLayoutShifts?.());
                });
            }),
    );
    if (shifts === undefined) throw new Error('layout shifts were not recorded on this page');
    return {
        layoutShift: shifts.reduce((sum, { value }) => sum + value, 0),
        layoutShifts: shifts.map(({ text }) => text),
    };
}

async function measureOverflow(page: Page): Promise<number> {
    const viewport = page.viewportSize();
    await page.setViewportSize(NARROW_VIEWPORT);
    const overflow = await page.evaluate(
        (width) =>
            new Promise<number>((resolve) => {
                requestAnimationFrame(() => {
                    resolve(document.documentElement.scrollWidth - width);
                });
            }),
        NARROW_VIEWPORT.width,
    );
    if (viewport !== null) await page.setViewportSize(viewport);
    return overflow;
}
