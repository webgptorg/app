import { readFile } from 'node:fs/promises';

import { createEngineApiClient } from '@ptbk/engine-api';
import type { InMemoryEngineCore } from '@ptbk/engine-api/in-memory';
import { z } from 'zod';

import type { HttpRoute } from './route';
import { defineHttpRoute } from './route';
import { problemResponse } from './route-handler';

const ICONS = [
    { name: 'icon-192-v1.png', sizes: '192x192', purpose: 'any' },
    { name: 'icon-512-v1.png', sizes: '512x512', purpose: 'any' },
    { name: 'icon-maskable-512-v1.png', sizes: '512x512', purpose: 'maskable' },
] as const;
const NO_QUERY = z.strictObject({});

/** The reference mock of the real engine-owned PWA routes. The project name must never be readable anonymously. */
export function createPwaRoutes(deps: { readonly core: () => InMemoryEngineCore }): readonly HttpRoute[] {
    const manifest = defineHttpRoute({
        transport: 'http',
        method: 'GET',
        path: '/manifest.webmanifest',
        auth: 'session',
        permission: null,
        rateLimit: 'ui-ip',
        params: null,
        query: NO_QUERY,
        headers: null,
        body: null,
        async handle({ actor, signal }) {
            const info = await createEngineApiClient(deps.core().transport(actor)).engine.get(signal);
            if (info.kind !== 'ok') return problemResponse({ code: 'internal-error' });
            return new Response(
                JSON.stringify({
                    id: '/',
                    name: info.data.name,
                    short_name: info.data.name,
                    start_url: '/',
                    scope: '/',
                    display: 'fullscreen',
                    background_color: '#17386C',
                    icons: ICONS.map(({ name, sizes, purpose }) => ({
                        src: `/pwa/${name}`,
                        sizes,
                        type: 'image/png',
                        purpose,
                    })),
                }),
                {
                    headers: {
                        'Content-Type': 'application/manifest+json',
                        'Cache-Control': 'no-store',
                    },
                },
            );
        },
    });
    const icons = ICONS.map(({ name }) =>
        defineHttpRoute({
            transport: 'http',
            method: 'GET',
            path: `/pwa/${name}`,
            auth: 'public',
            permission: null,
            rateLimit: 'ui-ip',
            params: null,
            query: NO_QUERY,
            headers: null,
            body: null,
            async handle({ signal }) {
                // Both the source checkout and the packaged mock carry these fixed, generic PNGs next to this module.
                const bytes = await readFile(new URL(`./pwa-icons/${name}`, import.meta.url), { signal });
                return new Response(new Uint8Array(bytes), {
                    headers: {
                        'Content-Type': 'image/png',
                        'Content-Length': String(bytes.length),
                        'Cache-Control': 'public, max-age=31536000, immutable',
                    },
                });
            },
        }),
    );
    return [manifest, ...icons];
}
