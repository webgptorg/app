import { decisionsFeature } from '../features/decisions/decisions-feature';
import { agentWizardFeature } from '../features/agent-wizard/agent-wizard-feature';
import { aiToolsFeature } from '../features/ai-tools/ai-tools-feature';
import { agentsFeature } from '../features/agents/agents-feature';
import { auditFeature } from '../features/audit/audit-feature';
import { bookFeature } from '../features/book/book-feature';
import { browserFeature, manualBrowserFeature } from '../features/browser/browser-feature';
import { chatFeature } from '../features/chat/chat-feature';
import { filesFeature } from '../features/files/files-feature';
import { externalActivityFeature } from '../features/external-activity/external-activity-feature';
import { homeFeature } from '../features/home/home-feature';
import { integrationsFeature } from '../features/integrations/integrations-feature';
import { membersFeature } from '../features/members/members-feature';
import { notificationsFeature } from '../features/notifications/notifications-feature';
import { onboardingFeature } from '../features/onboarding/onboarding-feature';
import { projectIntegrationsFeature } from '../features/project-integrations/project-integrations-feature';
import { runsFeature } from '../features/runs/runs-feature';
import { walletFeature } from '../features/wallet/wallet-feature';
import { securityFeature } from '../features/security/security-feature';
import { settingsFeature } from '../features/settings/settings-feature';
import { tasksFeature } from '../features/tasks/tasks-feature';
import { triggersFeature } from '../features/triggers/triggers-feature';
import type { FeatureDefinition } from './registry/feature';

/**
 * Every feature engine-ui knows. A feature task (U-03 to U-12) adds its definition here; the shell, guards and
 * palette derive everything else from this list, filtered by engine capability and the member's permissions.
 */
export const FEATURES: readonly FeatureDefinition[] = [
    homeFeature,
    notificationsFeature,
    agentsFeature,
    agentWizardFeature,
    chatFeature,
    tasksFeature,
    decisionsFeature,
    externalActivityFeature,
    runsFeature,
    triggersFeature,
    filesFeature,
    integrationsFeature,
    bookFeature,
    membersFeature,
    securityFeature,
    walletFeature,
    browserFeature,
    manualBrowserFeature,
    auditFeature,
    settingsFeature,
    aiToolsFeature,
    projectIntegrationsFeature,
    onboardingFeature,
];
