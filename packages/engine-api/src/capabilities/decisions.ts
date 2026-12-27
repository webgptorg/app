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
});
export type DecisionMutation = z.infer<typeof DecisionMutation>;
export const DecisionEvent = z.strictObject({
    kind: Operation,
    at: z.string(),
    actor: z.strictObject({ id: Name, name: Name, via: z.enum(['app', 'cli', 'chat', 'desktop']) }),
    choices: z.array(Choice).optional(),
    answer: Text.optional(),
    comment: Text.optional(),
    future: z.boolean().optional(),
    rule: Text.optional(),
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
});
export type Decision = z.infer<typeof Decision>;
export const DECISION_ROUTES = {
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
