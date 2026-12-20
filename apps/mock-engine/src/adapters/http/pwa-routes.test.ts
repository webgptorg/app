import { ENGINE_UI_CSP } from '@ptbk/engine-api';
import { createInMemoryEngineCore } from '@ptbk/engine-api/in-memory';
import { afterEach, describe, expect, it } from 'vitest';

import type { ApiHarness } from '../../testing/api-harness';
import { HARNESS_ORIGIN, createApiHarness } from '../../testing/api-harness';

let harness: ApiHarness | undefined;
afterEach(async () => {
    await harness?.close();
    harness = undefined;
});

const MANIFEST_URL = `${HARNESS_ORIGIN}/manifest.webmanifest`;

describe('native PWA installation on the mock engine', () => {
    it('serves the live project name only to a signed-in member, with a stable identity', async () => {
        const core = createInMemoryEngineCore();
        core.controller.updateEngine({ name: 'Private project – č' });
        harness = await createApiHarness({ core });
        const anonymous = await harness.fetch(null)(MANIFEST_URL);
        expect(anonymous.status).toBe(401);
        expect(anonymous.headers.get('cache-control')).toBe('no-store');
        expect(await anonymous.text()).not.toContain('Private project');

        const cookie = harness.signIn({ memberId: 'member-owner' });
        const fetch = harness.fetch(cookie);
        const first = await fetch(MANIFEST_URL);
        expect(first.status).toBe(200);
        expect(first.headers.get('content-type')).toContain('application/manifest+json');
        expect(first.headers.get('cache-control')).toBe('no-store');
        expect(first.headers.get('content-security-policy')).toBe(ENGINE_UI_CSP);
        expect(await first.json()).toMatchObject({
            name: 'Private project – č',
            short_name: 'Private project – č',
            id: '/',
            start_url: '/',
            scope: '/',
            display: 'fullscreen',
            background_color: '#17386C',
            icons: [
                { src: '/pwa/icon-192-v1.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                { src: '/pwa/icon-512-v1.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
                { src: '/pwa/icon-maskable-512-v1.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            ],
        });

        core.controller.updateEngine({ name: 'Renamed project' });
        const renamed = await fetch(MANIFEST_URL);
        expect(await renamed.json()).toMatchObject({
            name: 'Renamed project',
            short_name: 'Renamed project',
            id: '/',
            start_url: '/',
            scope: '/',
        });
        expect((await fetch(`${MANIFEST_URL}?unexpected=1`)).status).toBe(400);
    });

    it('serves the versioned generic PNGs to the launcher without a gateway session', async () => {
        harness = await createApiHarness({ core: createInMemoryEngineCore() });
        const fetch = harness.fetch(null);
        for (const [file, size] of [
            ['icon-192-v1.png', 192],
            ['icon-512-v1.png', 512],
            ['icon-maskable-512-v1.png', 512],
        ] as const) {
            const response = await fetch(`${HARNESS_ORIGIN}/pwa/${file}`);
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toBe('image/png');
            expect(response.headers.get('cache-control')).toContain('immutable');
            const bytes = Buffer.from(await response.arrayBuffer());
            expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
            expect(bytes.readUInt32BE(16)).toBe(size);
            expect(bytes.readUInt32BE(20)).toBe(size);
        }
    });
});
