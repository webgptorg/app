import { z } from 'zod';

import { CapabilityRef } from './capabilities/capability';
import { EngineId, Hostname } from './common';
import { defineRoute } from './route';

export const ENGINE_MODES = ['tunnel', 'direct', 'local'] as const;

const BookKeyword = z
    .string()
    .max(96)
    .regex(/^[A-Z][A-Z0-9_]*(?: [A-Z][A-Z0-9_]*)*$/);
const ModelField = z
    .string()
    .max(32)
    .regex(/^[a-z][a-z0-9-]*$/);
const ModelOption = z
    .string()
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/);

/** Vocabulary from the running Book language, not an inventory of installed tools or subscriptions. */
const BookLanguageInfo = z.strictObject({
    keywords: z.array(BookKeyword).min(1).max(512),
    modelAliases: z.array(BookKeyword).max(16),
    modelFields: z.array(ModelField).min(1).max(32),
    harnesses: z.array(ModelOption).max(64),
    thinkingLevels: z.array(ModelOption).max(32),
});

export const EngineInfo = z.strictObject({
    name: z.string().min(1).max(128),
    /**
     * The engine's ID, from which the UI derives the engine fingerprint. Engines on API 1.1 always send it; one on API
     * 1.0 does not, which reads as `null` (the UI then shows no fingerprint).
     */
    engineId: EngineId.nullable().default(null),
    /** The hostname the UI was loaded from: the default `<engineId>.<engine domain>` or a custom domain. */
    hostname: Hostname,
    /** `null` while the engine is not linked to a dashboard, e.g. in local mode. */
    dashboardUrl: z
        .url({ protocol: /^https$/ })
        .max(2048)
        .nullable(),
    mode: z.enum(ENGINE_MODES),
    /**
     * Optional capabilities (ADR 0016). Engines on API 1.0 do not send the field, which reads as none. Entries the
     * client does not know are kept but never match `supports`.
     */
    capabilities: z.array(CapabilityRef).max(64).default([]),
    /** Optional editor hints. Engines that do not send them continue to use the client's legacy vocabulary. */
    bookLanguage: BookLanguageInfo.optional(),
});
export type EngineInfo = z.infer<typeof EngineInfo>;

export const ENGINE_ROUTES = {
    getEngine: defineRoute({
        id: 'getEngine',
        method: 'GET',
        path: '/engine',
        summary: 'Get engine identity, mode and capabilities',
        permission: null,
        responses: { 200: { kind: 'json', schema: EngineInfo } },
    }),
} as const;
