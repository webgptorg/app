import { AGENT_ROUTES } from './agents';
import { API_TOKEN_ROUTES } from './api-tokens';
import { AUDIT_ROUTES } from './audit';
import { ACTIVITY_ROUTES } from './capabilities/activity';
import { AI_TOOL_ROUTES } from './capabilities/ai-tools';
import { FILE_ROUTES } from './capabilities/files';
import { INTEGRATION_ROUTES } from './capabilities/integrations';
import { RUN_ROUTES } from './capabilities/runs';
import { TASK_ROUTES } from './capabilities/tasks';
import { ACCESS_REQUEST_ROUTES } from './capabilities/access-requests';
import { LIVE_ROUTES } from './capabilities/live';
import { ONBOARDING_ROUTES } from './capabilities/onboarding';
import { TEST_CHAT_ROUTES } from './capabilities/test-chat';
import { TRIGGER_ROUTES } from './capabilities/triggers';
import { UPDATES_ROUTES } from './capabilities/updates';
import { NOTIFICATION_ROUTES } from './capabilities/notifications';
import { SCHEDULER_STATUS_ROUTES } from './capabilities/scheduler-status';
import { PROJECT_INTEGRATION_ROUTES } from './capabilities/project-integrations';
import { DECISION_ROUTES } from './capabilities/decisions';
import { EXTERNAL_ACTIVITY_ROUTES } from './capabilities/external-activity';
import { PROJECT_BRIEF_ROUTES } from './capabilities/project-brief';
import { VOICE_ROUTES } from './capabilities/voice';
import { WALLET_ROUTES } from './capabilities/wallet';
import { WALLET_DESKTOP_ROUTES } from './capabilities/wallet-desktop';
import { CHAT_ROUTES } from './chats';
import { ENGINE_ROUTES } from './engine';
import { EVENT_ROUTES } from './events';
import { FOLDER_ROUTES } from './folders';
import { ME_ROUTES } from './me';
import { MEMBER_ROUTES } from './members';
import { PASSKEY_ROUTES } from './passkeys';
import type { ProblemCode } from './problem-codes';
import type { RouteDefinition } from './route';
import { SECURITY_ROUTES } from './security';
import { SESSION_ROUTES } from './sessions';
import { SETTINGS_ROUTES } from './settings';

/** Every operation of the engine API, keyed by operation ID: the single source for client, OpenAPI and conformance. */
export const ENGINE_API_ROUTES = {
    ...ME_ROUTES,
    ...ENGINE_ROUTES,
    ...AGENT_ROUTES,
    ...EVENT_ROUTES,
    ...FOLDER_ROUTES,
    ...CHAT_ROUTES,
    ...MEMBER_ROUTES,
    ...API_TOKEN_ROUTES,
    ...SETTINGS_ROUTES,
    ...PASSKEY_ROUTES,
    ...SESSION_ROUTES,
    ...SECURITY_ROUTES,
    ...AUDIT_ROUTES,
    ...ACTIVITY_ROUTES,
    ...RUN_ROUTES,
    ...TASK_ROUTES,
    ...FILE_ROUTES,
    ...TRIGGER_ROUTES,
    ...INTEGRATION_ROUTES,
    ...TEST_CHAT_ROUTES,
    ...ACCESS_REQUEST_ROUTES,
    ...LIVE_ROUTES,
    ...ONBOARDING_ROUTES,
    ...WALLET_ROUTES,
    ...WALLET_DESKTOP_ROUTES,
    ...VOICE_ROUTES,
    ...AI_TOOL_ROUTES,
    ...UPDATES_ROUTES,
    ...NOTIFICATION_ROUTES,
    ...PROJECT_BRIEF_ROUTES,
    ...PROJECT_INTEGRATION_ROUTES,
    ...EXTERNAL_ACTIVITY_ROUTES,
    ...DECISION_ROUTES,
    ...SCHEDULER_STATUS_ROUTES,
} as const satisfies Readonly<Record<string, RouteDefinition>>;

export type EngineApiRouteId = keyof typeof ENGINE_API_ROUTES;
export type EngineApiRoute = (typeof ENGINE_API_ROUTES)[EngineApiRouteId];

export const ENGINE_API_ROUTE_LIST: readonly RouteDefinition[] = Object.values(ENGINE_API_ROUTES);

/** Problems any route may return, besides its own `problems`. */
export function commonProblems(route: RouteDefinition): readonly ProblemCode[] {
    const problems: ProblemCode[] = ['unauthenticated', 'rate-limited', 'internal-error', 'unavailable'];
    if (route.permission !== null) problems.push('forbidden');
    if (route.stepUp) problems.push('step-up-required');
    if (route.params || route.query || route.body) problems.push('validation-failed');
    if (route.query?.shape['cursor']) problems.push('invalid-cursor');
    if (route.params || route.draft) problems.push('not-found');
    if (route.capability) problems.push('capability-not-supported');
    return problems;
}
