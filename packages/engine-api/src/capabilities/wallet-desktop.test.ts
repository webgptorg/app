import { describe, expect, it } from 'vitest';

import { readJsonResponse } from '../reader';
import { KNOWN_CAPABILITIES } from './capability';
import {
    MAX_WALLET_DESKTOP_COORDINATE,
    MAX_WALLET_DESKTOP_TEXT,
    SendWalletDesktopInputBody,
    WALLET_DESKTOP_ROUTES,
    WalletDesktopFrame,
    WalletDesktopStatus,
} from './wallet-desktop';

const active = { state: 'active', reason: null, leaseId: 'native_1', endsAt: '2026-12-02T12:00:00Z' };
const png = { id: 'frame-1', width: 10, height: 20, mimeType: 'image/png', data: 'AAAA' };

describe('the desktop lease contract', () => {
    it('requires a separate capability, owner permission and step-up to start', () => {
        expect(WALLET_DESKTOP_ROUTES.startWalletDesktop).toMatchObject({
            capability: KNOWN_CAPABILITIES.walletDesktop,
            permission: 'browser.control',
            stepUp: true,
        });
        expect(WALLET_DESKTOP_ROUTES.startWalletDesktop.body.schema.safeParse({ request: 'replace' }).success).toBe(
            false,
        );
        expect(WALLET_DESKTOP_ROUTES.startWalletDesktop.body.schema.parse({})).toEqual({});
        for (const route of Object.values(WALLET_DESKTOP_ROUTES)) {
            expect(route.capability).toEqual(KNOWN_CAPABILITIES.walletDesktop);
            expect(route.permission).toBe('browser.control');
        }
    });

    it('exposes an ID only on a live lease and lets clients ignore added fields', () => {
        expect(WalletDesktopStatus.parse(active)).toEqual(active);
        expect(WalletDesktopStatus.safeParse({ ...active, state: 'available' }).success).toBe(false);
        expect(WalletDesktopStatus.safeParse({ ...active, leaseId: '../legacy' }).success).toBe(false);
        expect(WalletDesktopStatus.safeParse({ ...active, expiresAt: active.endsAt }).success).toBe(false);
        const route = WALLET_DESKTOP_ROUTES.getWalletDesktop;
        expect(readJsonResponse(route, route.responses[200], { ...active, extra: true })).toEqual(active);
    });

    it('takes bounded private media without a URL, alternate type, invalid base64 or unbounded dimensions', () => {
        expect(WalletDesktopFrame.parse(png)).toEqual(png);
        for (const bad of [
            { ...png, url: 'https://other.invalid/image' },
            { ...png, data: 'bad URI' },
            { ...png, mimeType: 'image/svg+xml' },
            { ...png, width: 0 },
            { ...png, height: MAX_WALLET_DESKTOP_COORDINATE + 1 },
        ]) {
            expect(WalletDesktopFrame.safeParse(bad).success).toBe(false);
        }
    });

    it.each([
        { op: 'clipboardRead' },
        { op: 'clipboardWrite', text: 'data' },
        { op: 'key', keys: ['Control', 'v'] },
        { op: 'key', keys: ['Shift', 'Alt', 'Tab'] },
        { op: 'key', keys: ['F12'] },
        { op: 'key', keys: ['Login'] },
        { op: 'type', text: '' },
        { op: 'type', text: 'text\ncommand' },
        { op: 'type', text: 'x'.repeat(MAX_WALLET_DESKTOP_TEXT + 1) },
        { op: 'click', x: -1, y: 1 },
        { op: 'click', x: 1, y: 2, count: 3 },
        { op: 'scroll', deltaX: 4_001, deltaY: 0 },
        { op: 'key', keys: ['Tab'], unsafe: true },
    ])('refuses the unsupported input %j', (input) => {
        expect(SendWalletDesktopInputBody.safeParse({ frameId: 'frame-1', input }).success).toBe(false);
    });

    it.each([
        { op: 'click', x: 1, y: 2, button: 'left', count: 1 },
        { op: 'scroll', deltaX: 0, deltaY: -10 },
        { op: 'key', keys: ['Shift', 'Tab'] },
        { op: 'key', keys: ['Enter'] },
        { op: 'type', text: 'náhodný údaj' },
    ])('accepts one bounded frame-scoped input %j', (input) => {
        expect(SendWalletDesktopInputBody.parse({ frameId: 'frame-1', input })).toEqual({ frameId: 'frame-1', input });
    });
});
