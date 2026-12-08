import { z } from 'zod';

import { cloudOffer, DIGITALOCEAN_MONTHLY_USD, providerId } from '../vps';
import { defineRoute, NO_INPUT } from './contract';
import { idSchema } from './routes';

export const vpsRoutes = {
    getVpsLaunch: defineRoute({
        method: 'GET',
        path: '/api/engines/link-codes/:linkCodeId/vps',
        auth: 'session',
        permission: 'engine.link',
        rateLimit: null,
        input: { ...NO_INPUT, params: z.strictObject({ linkCodeId: idSchema }) },
        output: z.strictObject({
            offer: cloudOffer.nullable(),
            reservation: z
                .strictObject({
                    provider: providerId,
                    startedAt: z.number().int().nonnegative(),
                    resourceId: z
                        .string()
                        .regex(/^[0-9]{1,16}$/)
                        .nullable(),
                })
                .nullable(),
        }),
        errorCodes: [],
    }),
    authorizeVps: defineRoute({
        method: 'POST',
        path: '/api/engines/link-codes/:linkCodeId/vps/authorize',
        auth: 'session',
        permission: 'engine.link',
        rateLimit: null,
        input: {
            ...NO_INPUT,
            params: z.strictObject({ linkCodeId: idSchema }),
            maxBodyBytes: 256,
            body: z.strictObject({ provider: providerId }),
        },
        output: z.strictObject({ clientId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/) }),
        errorCodes: ['vps-unavailable'],
    }),
    launchVps: defineRoute({
        method: 'POST',
        path: '/api/engines/link-codes/:linkCodeId/vps',
        auth: 'session',
        permission: 'engine.link',
        rateLimit: null,
        input: {
            ...NO_INPUT,
            params: z.strictObject({ linkCodeId: idSchema }),
            maxBodyBytes: 2048,
            body: z.strictObject({
                provider: providerId,
                monthlyUsd: z.literal(DIGITALOCEAN_MONTHLY_USD),
                code: z.string().min(1).max(512),
                verifier: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
            }),
        },
        output: z.strictObject({ submitted: z.literal(true) }),
        errorCodes: [
            'vps-unavailable',
            'provider-rejected',
            'vps-authorization-expired',
            'engine-limit',
            'not-entitled',
        ],
    }),
};
