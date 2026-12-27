import { z } from 'zod';

import { AiToolId, AiToolSignInId, HarnessAvailability, OpaqueId, Timestamp } from '../common';
import { defineRoute } from '../route';
import { openEnum, toTolerant } from '../tolerant';
import { KNOWN_CAPABILITIES } from './capability';
import {
    MAX_ONBOARDING_ACTIVITY,
    OnboardingActivity,
    OnboardingHarnessLoginAnswer,
    OnboardingHarnessLoginPrompt,
    OnboardingPromptId,
    OnboardingSecretAnswer,
    OnboardingSecretPrompt,
    UnsupportedOnboardingPromptReader,
} from './onboarding';

/**
 * AI tools (`ai-tools@1`): the coding tools a project's agents run on (Claude Code, OpenAI Codex, Gemini CLI, …), the
 * Reborn engine's harnesses. Members who oversee the project see each tool's status and run a real check; the owner
 * signs a tool in again, or gives it an API key, from the browser. A sign-in reuses onboarding's `harness-login` and
 * `secret` prompts, so the engine and the UI each have one implementation of them.
 *
 * Credentials stay on the engine: an API key goes only into the engine's own store and is never sent back, logged,
 * audited or put into an error; a login's codes are transient. Design: docs/engine-integration/ai-tools.md.
 */

export const MAX_AI_TOOLS = 16;
const ShortText = z.string().min(1).max(256);
const LongText = z.string().min(1).max(2048);

/**
 * `signed-in`: the last real check got an answer. `needs-sign-in`: never signed in, signed out, or its sign-in expired
 * or was revoked; the owner fixes it here. `error`: the tool is not ready for a non-login reason (a key
 * refused, a quota, the provider down). `not-installed`: a configured tool is not on this host.
 * `not-configured` and `disabled`: catalog entries, not in use by the project and never a login problem.
 */
export const AI_TOOL_STATUSES = [
    'signed-in',
    'needs-sign-in',
    'error',
    'not-installed',
    'not-configured',
    'disabled',
] as const;
export type AiToolStatus = (typeof AI_TOOL_STATUSES)[number];

/** `account`: the provider's own sign-in (a Claude or ChatGPT account). `api-key`: a key in the engine's store. */
export const AI_TOOL_AUTH_METHODS = ['account', 'api-key'] as const;
export const AiToolAuthMethod = z.enum(AI_TOOL_AUTH_METHODS);
export type AiToolAuthMethod = z.infer<typeof AiToolAuthMethod>;

/** Why a configured tool cannot work, as a closed code the UI words itself; `message` carries the engine's detail. */
export const AI_TOOL_PROBLEM_CODES = [
    /** It was signed in and the provider no longer accepts that sign-in (expired, revoked, refresh failed). */
    'sign-in-expired',
    /** It was never signed in on this project, or it was signed out. */
    'not-signed-in',
    /** The provider refused the API key. */
    'key-rejected',
    /** The account or key is out of quota or credit. */
    'quota-exceeded',
    /** The provider did not answer or answered with an error of its own. */
    'provider-unavailable',
    /** The check failed for another reason; `message` says which. */
    'check-failed',
    'not-installed',
] as const;
export type AiToolProblemCode = (typeof AI_TOOL_PROBLEM_CODES)[number];

/** `message` is the engine's words or the tool's own diagnostic: untrusted text, rendered as text, never a secret. */
export const AiToolProblem = z.strictObject({ code: z.enum(AI_TOOL_PROBLEM_CODES), message: LongText });
export type AiToolProblem = z.infer<typeof AiToolProblem>;

/**
 * How the tool is set up to authenticate. `account` is what the provider calls the signed-in account (an email, a plan
 * name), `null` when it does not say and always for `api-key`: nothing about a key is ever sent.
 */
export const AiToolAuth = z.strictObject({ method: AiToolAuthMethod, account: ShortText.nullable() });
export type AiToolAuth = z.infer<typeof AiToolAuth>;

const toolFields = {
    id: AiToolId,
    /** The tool's own name, e.g. "Claude Code". */
    name: ShortText,
    /** The installed version as the tool reports it; `null` when not installed or unknown. */
    version: z.string().min(1).max(64).nullable(),
    /** How it authenticates now; `null` while it has no credentials (never signed in, signed out, not installed). */
    auth: AiToolAuth.nullable(),
    /** The ways the owner can sign it in from the browser, in the engine's order; empty when only the host can. */
    signInMethods: z
        .array(AiToolAuthMethod)
        .max(AI_TOOL_AUTH_METHODS.length)
        .refine((methods) => new Set(methods).size === methods.length, { error: 'Each method may appear once' }),
    /** When a real call to the provider last finished, whatever its outcome; `null` before the first. */
    checkedAt: Timestamp.nullable(),
    /** A check runs now; `ai-tool.changed` follows when it ends. */
    checking: z.boolean(),
    /** An unavailable tool stays configured; the engine can use other tools and recheck this one. */
    availability: HarnessAvailability.optional(),
};

const isCatalogStatus = (status: AiToolStatus): boolean => status === 'not-configured' || status === 'disabled';

export const AiTool = z
    .strictObject({ ...toolFields, status: z.enum(AI_TOOL_STATUSES), problem: AiToolProblem.nullable() })
    .refine((tool) => (tool.problem === null) === (tool.status === 'signed-in' || isCatalogStatus(tool.status)), {
        error: 'Invalid problem for tool status',
        path: ['problem'],
    });
export type AiTool = z.infer<typeof AiTool>;

/**
 * A status, method or problem code a newer engine adds reads as `unknown`, so one tool never fails the whole list.
 * Without `refine`: a reader judges each field, not the engine's consistency.
 */
export const AiToolReader = toTolerant(
    z.object({
        ...toolFields,
        auth: z.object({ method: openEnum(AI_TOOL_AUTH_METHODS), account: ShortText.nullable() }).nullable(),
        signInMethods: z.array(openEnum(AI_TOOL_AUTH_METHODS)).max(8),
        status: openEnum(AI_TOOL_STATUSES),
        problem: z.object({ code: openEnum(AI_TOOL_PROBLEM_CODES), message: LongText }).nullable(),
    }),
);
export type ReadAiTool = z.output<typeof AiToolReader>;

/**
 * Only the project's enabled, configured tools in `items`, in the engine's preference order. Other known tools
 * appear in the optional catalog, not as problems. Readers of older engines still accept a list without a catalog.
 */
export const AiToolList = z
    .strictObject({
        items: z.array(AiTool).max(MAX_AI_TOOLS),
        availableItems: z.array(AiTool).max(MAX_AI_TOOLS).optional(),
    })
    .refine(
        ({ items, availableItems = [] }) => {
            const all = items.concat(availableItems);
            return (
                all.length <= MAX_AI_TOOLS &&
                all.every(({ status }, index) => isCatalogStatus(status) === index >= items.length) &&
                new Set(all.map(({ id }) => id)).size === all.length
            );
        },
        { error: 'Invalid configured/catalog tool list' },
    );
export const AiToolListReader = z.object({
    items: z.array(AiToolReader).max(MAX_AI_TOOLS),
    availableItems: z.array(AiToolReader).max(MAX_AI_TOOLS).optional(),
});

export const AiToolParams = z.strictObject({ aiToolId: AiToolId });
export const AiToolSignInParams = z.strictObject({ aiToolId: AiToolId, signInId: AiToolSignInId });

/** `account` starts the provider's sign-in (a `harness-login` prompt); `api-key` asks for a key (a `secret` prompt). */
export const StartAiToolSignInBody = z.strictObject({ method: AiToolAuthMethod });

/** The prompts a sign-in shows: exactly onboarding's, so one form renders both. `canGoBack` is always `false`. */
export const AiToolSignInPrompt = z.discriminatedUnion('kind', [OnboardingHarnessLoginPrompt, OnboardingSecretPrompt]);
export type AiToolSignInPrompt = z.infer<typeof AiToolSignInPrompt>;

/**
 * `pending`: a prompt waits for the owner (or for the provider, while a device login is `waiting`); poll. `working`:
 * the engine verifies new credentials with a real call and shows no prompt; poll. `completed`: verified, `tool` is
 * `signed-in` and the new credentials are in use.
 */
export const AI_TOOL_SIGN_IN_STATUSES = ['pending', 'working', 'completed'] as const;

const signInFields = {
    id: AiToolSignInId,
    aiToolId: AiToolId,
    /** The method shown now; an alternative may switch it ("Use an API key instead"). */
    method: AiToolAuthMethod,
    /** The engine's verification steps, e.g. "Check Claude Code": running, done or failed and why. */
    activity: z.array(OnboardingActivity).max(MAX_ONBOARDING_ACTIVITY).default([]),
    /** The engine forgets an unfinished sign-in after this; reading it then is 404. */
    expiresAt: Timestamp,
};

/**
 * One owner's attempt to sign a tool in, bound to the gateway session that started it: any other session, the same
 * member's included, gets 404 for it. A tool has at most one; starting another ends the previous one.
 */
export const AiToolSignIn = z.strictObject({
    ...signInFields,
    status: z.enum(AI_TOOL_SIGN_IN_STATUSES),
    /** Present exactly while `status` is `pending`. */
    prompt: AiToolSignInPrompt.nullable(),
    /** The tool as it is now. */
    tool: AiTool,
});
export type AiToolSignIn = z.infer<typeof AiToolSignIn>;

/** Tolerant, with a prompt of a kind this contract does not know read as `unsupported`, as in onboarding. */
export const AiToolSignInReader = toTolerant(
    z.object({
        ...signInFields,
        status: openEnum(AI_TOOL_SIGN_IN_STATUSES),
        prompt: z.union([AiToolSignInPrompt, UnsupportedOnboardingPromptReader]).nullable(),
        tool: AiToolReader,
    }),
);
export type ReadAiToolSignIn = z.output<typeof AiToolSignInReader>;

/**
 * `answer` carries the prompt's kind of answer; `alternative` takes one of its alternatives without `href`. A refused
 * key or code comes back as the same kind of prompt with `error` and a new `id`; the refused value is not kept.
 */
export const AnswerAiToolSignInBody = z.discriminatedUnion('action', [
    z.strictObject({
        promptId: OnboardingPromptId,
        action: z.literal('answer'),
        answer: z.discriminatedUnion('kind', [OnboardingSecretAnswer, OnboardingHarnessLoginAnswer]),
    }),
    z.strictObject({ promptId: OnboardingPromptId, action: z.literal('alternative'), alternativeId: OpaqueId }),
]);
export type AnswerAiToolSignInBody = z.infer<typeof AnswerAiToolSignInBody>;

/** A tool changed: its status, a check started or ended, a sign-in completed. Sent to members with `ai-tools.read`. */
export const AiToolChangedEvent = z.strictObject({ type: z.literal('ai-tool.changed'), aiToolId: AiToolId });

/**
 * Named project harness management is independently negotiated. The original provider-addressed list remains
 * available to older clients; instance IDs also work with the existing check and sign-in routes.
 */
export const HarnessInstanceName = z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(64);
const HarnessRevision = z.string().min(1).max(128);
const managedFields = {
    instanceName: HarnessInstanceName,
    variant: ShortText,
    revision: HarnessRevision,
    enabled: z.boolean(),
};
export const ManagedAiTool = z.strictObject({ ...managedFields, tool: AiTool });
export const ManagedAiToolReader = z.object({ ...managedFields, tool: AiToolReader });
export type ReadManagedAiTool = z.output<typeof ManagedAiToolReader>;
const HarnessCatalogEntry = z.strictObject({
    variant: ShortText,
    name: ShortText,
    canInstall: z.boolean(),
    installed: z.boolean(),
});
const inventoryFields = { catalog: z.array(HarnessCatalogEntry).max(64) };
export const AiToolInventory = z.strictObject({
    ...inventoryFields,
    items: z.array(ManagedAiTool).max(256),
});
export const AiToolInventoryReader = z.object({
    ...inventoryFields,
    items: z.array(ManagedAiToolReader).max(256),
});
const managementTarget = {
    id: AiToolId,
    revision: HarnessRevision,
    confirmLast: z.boolean().default(false),
    finishCurrent: z.boolean().default(false),
};
export const ManageAiToolBody = z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('add'), variant: ShortText, name: HarnessInstanceName }),
    z.strictObject({ action: z.literal('rename'), ...managementTarget, name: HarnessInstanceName }),
    z.strictObject({ action: z.literal('enable'), ...managementTarget }),
    z.strictObject({ action: z.literal('disable'), ...managementTarget }),
    z.strictObject({ action: z.literal('remove'), ...managementTarget }),
    z.strictObject({ action: z.literal('move'), ...managementTarget, direction: z.enum(['up', 'down']) }),
]);
export type ManageAiToolBody = z.input<typeof ManageAiToolBody>;
const requirement = z.strictObject({ kind: z.enum(['in-use', 'last-of-type']), message: LongText });
const managementResult = z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('applied'), inventory: AiToolInventory }),
    z.strictObject({ status: z.literal('needs-confirmation'), requirements: z.array(requirement).min(1).max(2) }),
]);
const managementResultReader = z.discriminatedUnion('status', [
    z.object({ status: z.literal('applied'), inventory: AiToolInventoryReader }),
    z.object({ status: z.literal('needs-confirmation'), requirements: z.array(requirement).min(1).max(2) }),
]);

/** A meter is provider-defined; periods and model/account scopes are not enumerated. Unknown values stay null. */
const usageMeterFields = {
    id: ShortText,
    label: ShortText,
    kind: ShortText,
    scope: ShortText.nullable(),
    usedPercent: z.number().min(0).nullable(),
    used: z.number().nonnegative().nullable(),
    total: z.number().nonnegative().nullable(),
    remaining: z.number().nonnegative().nullable(),
    unit: ShortText.nullable(),
    windowDurationMinutes: z.number().positive().nullable(),
    resetsAt: Timestamp.nullable(),
    unlimited: z.boolean(),
};
export const HarnessUsageMeter = z.strictObject(usageMeterFields);
const usageSnapshotFields = {
    observedAt: Timestamp.nullable(),
    meters: z.array(HarnessUsageMeter).max(128),
    plan: ShortText.nullable(),
    settingsUrl: z
        .url({ protocol: /^https$/ })
        .max(2048)
        .nullable(),
    sharedWith: z.array(ShortText).max(256),
};
export const HARNESS_USAGE_STATES = ['fresh', 'stale', 'unavailable', 'unsupported'] as const;
export const HarnessUsage = z.strictObject({
    ...usageSnapshotFields,
    status: z.enum(HARNESS_USAGE_STATES),
});
export const HarnessUsageReader = z.object({
    ...usageSnapshotFields,
    meters: z.array(z.object(usageMeterFields)).max(128),
    status: openEnum(HARNESS_USAGE_STATES),
});
export type ReadHarnessUsage = z.output<typeof HarnessUsageReader>;
export const HarnessUsageQuery = z.strictObject({ refresh: z.enum(['true']).optional() });

const capability = KNOWN_CAPABILITIES.aiTools;
const oneTool = { kind: 'json', schema: AiTool, read: AiToolReader } as const;
const oneSignIn = { kind: 'json', schema: AiToolSignIn, read: AiToolSignInReader } as const;

export const AI_TOOL_ROUTES = {
    getHarnessUsage: defineRoute({
        id: 'getHarnessUsage',
        method: 'GET',
        path: '/ai-tool-usage/{aiToolId}',
        summary: 'Read provider-reported usage meters for a configured harness, without inference',
        description:
            'Cached for five minutes. refresh=true requests a rate-limited fresh read. No credentials or raw provider response are returned.',
        permission: 'ai-tools.read',
        capability: KNOWN_CAPABILITIES.aiToolUsage,
        params: AiToolParams,
        query: HarnessUsageQuery,
        responses: { 200: { kind: 'json', schema: HarnessUsage, read: HarnessUsageReader } },
    }),
    listManagedAiTools: defineRoute({
        id: 'listManagedAiTools',
        method: 'GET',
        path: '/ai-tool-management',
        summary: 'List named harness instances and supported adapters',
        permission: 'ai-tools.read',
        capability: KNOWN_CAPABILITIES.aiToolManagement,
        responses: { 200: { kind: 'json', schema: AiToolInventory, read: AiToolInventoryReader } },
    }),
    manageAiTool: defineRoute({
        id: 'manageAiTool',
        method: 'POST',
        path: '/ai-tool-management',
        summary: 'Manage one harness instance',
        permission: 'ai-tools.manage',
        stepUp: true,
        capability: KNOWN_CAPABILITIES.aiToolManagement,
        body: { kind: 'json', schema: ManageAiToolBody },
        problems: ['revision-conflict'],
        responses: { 200: { kind: 'json', schema: managementResult, read: managementResultReader } },
    }),
    listAiTools: defineRoute({
        id: 'listAiTools',
        method: 'GET',
        path: '/ai-tools',
        summary: 'List configured AI tools and catalog',
        permission: 'ai-tools.read',
        capability,
        responses: { 200: { kind: 'json', schema: AiToolList, read: AiToolListReader } },
    }),
    getAiTool: defineRoute({
        id: 'getAiTool',
        method: 'GET',
        path: '/ai-tools/{aiToolId}',
        summary: 'Get an AI tool',
        description: 'Poll while `checking` is true, or listen for `ai-tool.changed`.',
        permission: 'ai-tools.read',
        capability,
        params: AiToolParams,
        responses: { 200: oneTool },
    }),
    checkAiTool: defineRoute({
        id: 'checkAiTool',
        method: 'POST',
        path: '/ai-tools/{aiToolId}/check',
        summary: 'Check configured tool',
        description:
            '202: tool, `checking` if pending. Event on completion: `ai-tool.changed`. Catalog: 404. ' +
            'Rate-limited model call, idempotent while checking; read permission suffices (no credential changes).',
        permission: 'ai-tools.read',
        capability,
        params: AiToolParams,
        responses: { 202: oneTool },
        problems: ['ai-tool-not-installed'],
    }),
    startAiToolSignIn: defineRoute({
        id: 'startAiToolSignIn',
        method: 'POST',
        path: '/ai-tools/{aiToolId}/sign-ins',
        summary: 'Sign in or set up an AI tool',
        description:
            '201: first prompt. Verified credentials replace old ones and configure catalog tools. ' +
            'Methods outside `signInMethods`: 422 `ai-tool-method-unsupported`. Ends prior sign-in.',
        permission: 'ai-tools.manage',
        capability,
        params: AiToolParams,
        body: { kind: 'json', schema: StartAiToolSignInBody },
        responses: { 201: oneSignIn },
        problems: ['ai-tool-not-installed', 'ai-tool-method-unsupported'],
        stepUp: true,
    }),
    getAiToolSignIn: defineRoute({
        id: 'getAiToolSignIn',
        method: 'GET',
        path: '/ai-tools/{aiToolId}/sign-ins/{signInId}',
        summary: 'Get a sign-in this session started',
        description: 'Poll while `working`, or while a `harness-login` prompt is `waiting` or `verifying`.',
        permission: 'ai-tools.manage',
        capability,
        params: AiToolSignInParams,
        responses: { 200: oneSignIn },
    }),
    answerAiToolSignIn: defineRoute({
        id: 'answerAiToolSignIn',
        method: 'POST',
        path: '/ai-tools/{aiToolId}/sign-ins/{signInId}/answer',
        summary: "Answer the sign-in's prompt, or take one of its alternatives",
        description:
            'Stale `promptId`: 409 `ai-tool-sign-in-stale`, no changes. Wrong answer kind or unoffered alternative without `href`: ' +
            '400 `validation-failed`. A real call verifies a key before replacement. Keys and login codes are never logged, audited, ' +
            'returned or stored outside the engine’s credential store.',
        permission: 'ai-tools.manage',
        capability,
        params: AiToolSignInParams,
        body: { kind: 'json', schema: AnswerAiToolSignInBody },
        responses: { 200: oneSignIn },
        problems: ['ai-tool-sign-in-stale'],
    }),
    cancelAiToolSignIn: defineRoute({
        id: 'cancelAiToolSignIn',
        method: 'DELETE',
        path: '/ai-tools/{aiToolId}/sign-ins/{signInId}',
        summary: 'Abandon a sign-in; the tool keeps the credentials it had',
        permission: 'ai-tools.manage',
        capability,
        params: AiToolSignInParams,
        responses: { 204: { kind: 'empty' } },
    }),
    signOutAiTool: defineRoute({
        id: 'signOutAiTool',
        method: 'DELETE',
        path: '/ai-tools/{aiToolId}/credentials',
        summary: 'Sign out and remove project credentials',
        description:
            'Idempotent; catalog tools return 404. Returns `needs-sign-in` with `not-signed-in`. Work fails with ' +
            '`ai-tool-sign-in-required` until sign-in.',
        permission: 'ai-tools.manage',
        capability,
        params: AiToolParams,
        responses: { 200: oneTool },
        problems: ['ai-tool-not-installed'],
        stepUp: true,
    }),
} as const;
