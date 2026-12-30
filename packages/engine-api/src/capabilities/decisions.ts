import { z } from 'zod';
import { defineRoute } from '../route';
import { KNOWN_CAPABILITIES } from './capability';

const Name = z.string().min(1).max(500);
const Text = z.string().max(1_000_000);
const Choice = z.string().max(128);
const Operation = z.enum(['answer', 'comment', 'defer', 'revoke', 'archive', 'reopen']);
export const DecisionMutation = z.strictObject({
    name: Name,
    revision: z.string().length(64),
    kind: Operation,
    choices: z.array(Choice).max(50).optional(),
    answer: Text.optional(),
    comment: Text.optional(),
    future: z.boolean().optional(),
    rule: Text.optional(),
    expiresAt: z.string().optional(),
    supersedes: z.array(Name).max(100).optional(),
});
export type DecisionMutation = z.infer<typeof DecisionMutation>;
export const DecisionEvent = z.strictObject({
    chat: Name.optional(),
    kind: Operation,
    at: z.string(),
    actor: z.strictObject({ id: Name, name: Name, via: z.enum(['app', 'cli', 'chat', 'desktop']) }),
    choices: z.array(Choice).optional(),
    answer: Text.optional(),
    comment: Text.optional(),
    future: z.boolean().optional(),
    rule: Text.optional(),
    expiresAt: z.string().optional(),
    supersedes: z.array(Name).max(100).optional(),
});
export const Decision = z.strictObject({
    name: Name,
    revision: z.string(),
    path: z.string(),
    createdAt: z.string(),
    agents: z.array(Name),
    tasks: z.array(Name),
    chats: z.array(Name),
    activities: z.array(Name),
    summary: Text,
    context: Text,
    options: z.array(z.strictObject({ key: Choice, label: Text, detail: Text })),
    multiple: z.boolean(),
    impact: z.number().nonnegative().nullable(),
    impactReason: Text,
    methodology: Text.optional(),
    topic: Text.optional(),
    recommendation: Text.optional(),
    status: z.enum(['pending', 'answered', 'revoked', 'archived']),
    history: z.array(DecisionEvent),
    resolution: DecisionEvent.optional(),
    reviews: z
        .array(z.strictObject({ kind: z.enum(['suspend', 'withdraw']), at: z.string(), agent: Name, reason: Text }))
        .optional(),
    suspended: z.boolean().optional(),
});
export type Decision = z.infer<typeof Decision>;
export const AUTONOMY_PRESETS = {
    cautious: { lowImpact: 1, highImpact: 2, sampleSize: 5 },
    balanced: { lowImpact: 2, highImpact: 3, sampleSize: 3 },
    autonomous: { lowImpact: 3, highImpact: 4, sampleSize: 2 },
} as const;
export const DecisionPolicy = z
    .strictObject({
        mode: z.enum(['cautious', 'balanced', 'autonomous']),
        lowImpact: z.number().nonnegative(),
        highImpact: z.number().nonnegative(),
        sampleSize: z.number().int().min(2),
    })
    .refine((value) => value.lowImpact <= value.highImpact, { message: 'Low impact must not exceed high impact' });
export type DecisionPolicy = z.infer<typeof DecisionPolicy>;
export const DECISION_ROUTES = {
    getDecisionPolicy: defineRoute({
        id: 'getDecisionPolicy',
        method: 'GET',
        path: '/decisions/policy',
        summary: 'Read project decision autonomy',
        permission: 'settings.manage',
        capability: KNOWN_CAPABILITIES.decisionAutonomy,
        responses: { 200: { kind: 'json', schema: DecisionPolicy } },
    }),
    setDecisionPolicy: defineRoute({
        id: 'setDecisionPolicy',
        method: 'POST',
        path: '/decisions/policy',
        summary: 'Save project decision autonomy',
        permission: 'settings.manage',
        capability: KNOWN_CAPABILITIES.decisionAutonomy,
        body: { kind: 'json', schema: DecisionPolicy },
        responses: { 200: { kind: 'json', schema: DecisionPolicy } },
        problems: ['validation-failed'],
    }),
    listDecisions: defineRoute({
        id: 'listDecisions',
        method: 'GET',
        path: '/decisions',
        summary: 'List project decisions in engine priority order',
        permission: 'chats.read',
        capability: KNOWN_CAPABILITIES.decisions,
        responses: {
            200: {
                kind: 'json',
                schema: z.strictObject({ items: z.array(Decision), pending: z.number().int().nonnegative() }),
            },
        },
    }),
    mutateDecision: defineRoute({
        id: 'mutateDecision',
        method: 'POST',
        path: '/decisions/mutate',
        summary: 'Record a human decision or revision',
        permission: 'chats.write',
        capability: KNOWN_CAPABILITIES.decisions,
        body: { kind: 'json', schema: DecisionMutation },
        responses: { 200: { kind: 'json', schema: Decision } },
        problems: ['not-found', 'validation-failed', 'revision-conflict'],
    }),
} as const;
