import { z } from 'zod';

import { defineRoute } from '../route';
import { KNOWN_CAPABILITIES } from './capability';

/** An owner can authorize a local process or a private network destination on the engine host. */
export const PROJECT_INTEGRATION_PERMISSION = 'ai-tools.manage' as const;
export const ProjectIntegrationName = z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(64);
const Label = z.string().min(1).max(1024);
const Message = z.string().min(1).max(16_384);
const HostSource = z.enum(['claude', 'cursor', 'codex']);
const KeyType = z.enum(['api-key', 'bearer']);
const Url = z.string().min(1).max(8192);
const fields = {
    name: ProjectIntegrationName,
    enabled: z.boolean(),
    kind: z.enum(['http', 'sse', 'stdio', 'skill']),
    url: Url.optional(),
    command: z.string().min(1).max(4096).optional(),
    args: z.array(z.string().max(4096)).max(256).optional(),
    credential: Label.optional(),
    envKey: z
        .string()
        .max(128)
        .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
        .optional(),
};
/** A source reference only. The engine is authoritative for allowed destinations, approval and secret binding. */
export const ProjectIntegrationInput = z
    .strictObject(fields)
    .refine((item) =>
        item.kind === 'stdio' ? !!item.command && !item.url : !!item.url && !item.command && !item.args && !item.envKey,
    );
export type ProjectIntegrationInput = z.infer<typeof ProjectIntegrationInput>;

export const ProjectIntegration = z.strictObject({
    ...fields,
    approved: z.boolean(),
    status: z.string().min(1).max(128),
    tools: z.array(Label).max(10_000),
    skills: z.array(Label).max(10_000),
    agents: z.array(Label).max(10_000),
});
export type ProjectIntegration = z.infer<typeof ProjectIntegration>;

export const ProjectIntegrations = z.strictObject({
    items: z.array(ProjectIntegration).max(1024),
    credentials: z
        .array(z.strictObject({ name: Label, kind: z.enum(['api-key', 'bearer', 'oauth']), updatedAt: Label }))
        .max(1024),
    attention: z.array(z.strictObject({ id: Label, message: Message, name: Label })).max(4096),
    imports: z.array(HostSource).max(3),
});
export type ProjectIntegrations = z.infer<typeof ProjectIntegrations>;

const target = { name: ProjectIntegrationName, item: ProjectIntegrationInput };
export const PROJECT_IMPORT_LIMIT = 1_048_576;
/** The owner submits the exact configuration they saw alongside approval and credential writes. */
export const ManageProjectIntegrationsBody = z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('save'), item: ProjectIntegrationInput }),
    z.strictObject({
        op: z.enum(['enable', 'disable', 'remove', 'test', 'forget-credential']),
        name: ProjectIntegrationName,
    }),
    z.strictObject({ op: z.literal('approve'), ...target }),
    z.strictObject({
        op: z.literal('credential'),
        ...target,
        kind: KeyType,
        value: z.string().min(1).max(65_536),
        header: z
            .string()
            .max(128)
            .regex(/^[A-Za-z0-9-]+$/)
            .optional(),
    }),
    z.strictObject({ op: z.literal('oauth'), ...target, clientId: Label.optional() }),
    z.strictObject({ op: z.literal('oauth-finish'), callbackUrl: Url }),
    z.strictObject({
        op: z.literal('preview'),
        source: z.enum(['claude', 'cursor', 'codex', 'json', 'toml']),
        content: z.string().max(PROJECT_IMPORT_LIMIT).optional(),
    }),
    z.strictObject({ op: z.literal('dismiss') }),
    z.strictObject({ op: z.literal('approve-script'), id: Label }),
    z.strictObject({ op: z.literal('reject'), id: Label }),
]);
export type ManageProjectIntegrationsBody = z.input<typeof ManageProjectIntegrationsBody>;

export const ProjectIntegrationResult = z.strictObject({
    message: Message,
    authorizationUrl: z
        .url({ protocol: /^https$/ })
        .max(16_384)
        .optional(),
    candidates: z.array(ProjectIntegrationInput).max(1024).optional(),
});
export type ProjectIntegrationResult = z.infer<typeof ProjectIntegrationResult>;

const access = {
    path: '/project-integrations',
    permission: PROJECT_INTEGRATION_PERMISSION,
    capability: KNOWN_CAPABILITIES.projectIntegrations,
} as const;
export const PROJECT_INTEGRATION_ROUTES = {
    getProjectIntegrations: defineRoute({
        ...access,
        id: 'getProjectIntegrations',
        method: 'GET',
        summary: 'List project MCP servers, skills and pending owner decisions',
        responses: { 200: { kind: 'json', schema: ProjectIntegrations } },
    }),
    manageProjectIntegrations: defineRoute({
        ...access,
        id: 'manageProjectIntegrations',
        method: 'POST',
        stepUp: true,
        summary: 'Manage project MCP servers, skills or their Wallet access',
        description:
            'Owner-only. Import is a preview until explicitly saved. Access keys and callback codes are write-only. Approval is bound to the displayed configuration.',
        body: { kind: 'json', schema: ManageProjectIntegrationsBody },
        problems: ['revision-conflict', 'name-taken', 'not-found', 'wallet-not-ready', 'payload-too-large'],
        responses: { 200: { kind: 'json', schema: ProjectIntegrationResult } },
    }),
} as const;
