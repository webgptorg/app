import { z } from 'zod';

import { Timestamp } from '../common';
import { defineRoute } from '../route';
import { KNOWN_CAPABILITIES } from './capability';
import { BrowserSessionParams } from './live';
import { LiveKey } from './live-channel';

export const MAX_WALLET_DESKTOP_COORDINATE = 32_768;
export const MAX_WALLET_DESKTOP_SCROLL = 4_000;
export const MAX_WALLET_DESKTOP_TEXT = 256;
export const MAX_WALLET_DESKTOP_FRAME_BASE64 = 16_777_216;

const DesktopId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const Coordinate = z.number().min(0).max(MAX_WALLET_DESKTOP_COORDINATE);
const Delta = z.number().min(-MAX_WALLET_DESKTOP_SCROLL).max(MAX_WALLET_DESKTOP_SCROLL);
const Dimension = z.int().min(1).max(MAX_WALLET_DESKTOP_COORDINATE);

export const WalletDesktopUnavailableReason = z.enum([
    'headless',
    'not-pending',
    'disabled',
    'native-unavailable',
    'busy',
]);

export const WalletDesktopStatus = z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('available'), reason: z.null(), leaseId: z.null(), endsAt: z.null() }),
    z.strictObject({
        state: z.literal('unavailable'),
        reason: WalletDesktopUnavailableReason,
        leaseId: z.null(),
        endsAt: z.null(),
    }),
    z.strictObject({ state: z.literal('active'), reason: z.null(), leaseId: DesktopId, endsAt: Timestamp }),
]);
export type WalletDesktopStatus = z.infer<typeof WalletDesktopStatus>;

export const WalletDesktopFrame = z.strictObject({
    id: DesktopId,
    width: Dimension,
    height: Dimension,
    mimeType: z.literal('image/png'),
    data: z.base64().min(4).max(MAX_WALLET_DESKTOP_FRAME_BASE64),
});
export type WalletDesktopFrame = z.infer<typeof WalletDesktopFrame>;

/** No clipboard, system shortcuts or low-level native commands. One key alone or with Shift is sufficient for dialogs. */
const WalletDesktopKeys = z.union([z.tuple([LiveKey]), z.tuple([z.literal('Shift'), LiveKey])]);

export const WalletDesktopInput = z.discriminatedUnion('op', [
    z.strictObject({
        op: z.literal('click'),
        x: Coordinate,
        y: Coordinate,
        button: z.enum(['left', 'right', 'middle']).optional(),
        count: z.union([z.literal(1), z.literal(2)]).optional(),
    }),
    z.strictObject({ op: z.literal('scroll'), deltaX: Delta, deltaY: Delta }),
    z.strictObject({ op: z.literal('key'), keys: WalletDesktopKeys }),
    z.strictObject({
        op: z.literal('type'),
        text: z
            .string()
            .min(1)
            .max(MAX_WALLET_DESKTOP_TEXT)
            .regex(/^[^\p{C}]+$/u),
    }),
]);
export type WalletDesktopInput = z.infer<typeof WalletDesktopInput>;

export const SendWalletDesktopInputBody = z.strictObject({ frameId: DesktopId, input: WalletDesktopInput });
export type SendWalletDesktopInputBody = z.infer<typeof SendWalletDesktopInputBody>;

const LeaseParams = BrowserSessionParams.extend({ leaseId: DesktopId });
const capability = KNOWN_CAPABILITIES.walletDesktop;
const status = { 200: { kind: 'json', schema: WalletDesktopStatus } } as const;
const desktopPath = '/live-sessions/{sessionId}/desktop';
const leasePath = `${desktopPath}/{leaseId}` as const;

/** Scoped owner fallback for one Wallet sign-in tab over the existing same-origin gateway and TLS connection. */
export const WALLET_DESKTOP_ROUTES = {
    getWalletDesktop: defineRoute({
        id: 'getWalletDesktop',
        method: 'GET',
        path: desktopPath,
        summary: 'Check the desktop fallback for the caller’s own Wallet sign-in session',
        description: 'Reading availability never grants control or starts capturing. 404 for another gateway session.',
        permission: 'browser.control',
        capability,
        params: BrowserSessionParams,
        responses: status,
        problems: ['browser-session-ended'],
    }),
    startWalletDesktop: defineRoute({
        id: 'startWalletDesktop',
        method: 'POST',
        path: desktopPath,
        summary: 'Take exclusive, expiring control of the engine host desktop for this Wallet sign-in',
        description:
            'Requires a fresh passkey assertion, the owner’s own attached Wallet sign-in tab and the same Wallet record or current request step. ' +
            'The tab is kept open without handing it back. The host must provide a visible project browser and native desktop.',
        permission: 'browser.control',
        capability,
        params: BrowserSessionParams,
        body: { kind: 'json', schema: z.strictObject({}) },
        responses: status,
        problems: ['browser-busy', 'browser-session-ended'],
        stepUp: true,
    }),
    endWalletDesktop: defineRoute({
        id: 'endWalletDesktop',
        method: 'DELETE',
        path: leasePath,
        summary: 'End only the desktop lease and return to the same Wallet browser session',
        description: 'Never hands back the browser tab nor resolves or advances its pending Wallet request.',
        permission: 'browser.control',
        capability,
        params: LeaseParams,
        responses: status,
        problems: ['browser-session-ended'],
    }),
    getWalletDesktopFrame: defineRoute({
        id: 'getWalletDesktopFrame',
        method: 'GET',
        path: `${leasePath}/frame`,
        summary: 'Read one private PNG of the primary desktop for the active owner lease',
        description: 'Not cacheable. The frame identifier is scoped to the owner lease and the current desktop state.',
        permission: 'browser.control',
        capability,
        params: LeaseParams,
        responses: { 200: { kind: 'json', schema: WalletDesktopFrame } },
        problems: ['browser-busy', 'browser-session-ended'],
    }),
    sendWalletDesktopInput: defineRoute({
        id: 'sendWalletDesktopInput',
        method: 'POST',
        path: `${leasePath}/input`,
        summary: 'Send one private desktop input tied to a recent frame of the active owner lease',
        description:
            'No replay after an uncertain result. Inputs and their contents never go to an agent or audit log.',
        permission: 'browser.control',
        capability,
        params: LeaseParams,
        body: { kind: 'json', schema: SendWalletDesktopInputBody },
        responses: { 200: { kind: 'json', schema: z.strictObject({ accepted: z.literal(true) }) } },
        problems: ['browser-busy', 'browser-session-ended'],
    }),
} as const;
