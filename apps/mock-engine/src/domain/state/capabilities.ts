import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { CapabilityRef } from '@ptbk/engine-api';
import type { FileUploadPolicies } from '@ptbk/engine-api/in-memory';
import { z } from 'zod';

/** The capabilities by their IDs, each at the version this mock serves. */
const MOCK_CAPABILITIES = {
    runs: KNOWN_CAPABILITIES.runs,
    tasks: KNOWN_CAPABILITIES.tasks,
    files: KNOWN_CAPABILITIES.files,
    'chat-attachments': KNOWN_CAPABILITIES.chatAttachments,
    triggers: KNOWN_CAPABILITIES.triggers,
    integrations: KNOWN_CAPABILITIES.integrations,
    'test-chat': KNOWN_CAPABILITIES.testChat,
    'access-requests': KNOWN_CAPABILITIES.accessRequests,
    'file-scanning': KNOWN_CAPABILITIES.fileScanning,
    members: KNOWN_CAPABILITIES.members,
    'member-profile': KNOWN_CAPABILITIES.memberProfile,
    'api-tokens': KNOWN_CAPABILITIES.apiTokens,
    audit: KNOWN_CAPABILITIES.audit,
    'book-editor': KNOWN_CAPABILITIES.bookEditor,
    'agent-management': KNOWN_CAPABILITIES.agentManagement,
    onboarding: KNOWN_CAPABILITIES.onboarding,
    wallet: KNOWN_CAPABILITIES.wallet,
    'ai-tools': KNOWN_CAPABILITIES.aiTools,
    'ai-tool-management': KNOWN_CAPABILITIES.aiToolManagement,
    'ai-tool-usage': KNOWN_CAPABILITIES.aiToolUsage,
    updates: KNOWN_CAPABILITIES.updates,
    'engine-update-priority': KNOWN_CAPABILITIES.engineUpdatePriority,
    'engine-update-manual': KNOWN_CAPABILITIES.engineUpdateManual,
    notifications: KNOWN_CAPABILITIES.notifications,
    'scheduler-status': KNOWN_CAPABILITIES.schedulerStatus,
    'project-brief': KNOWN_CAPABILITIES.projectBrief,
    decisions: KNOWN_CAPABILITIES.decisions,
    'decision-autonomy': KNOWN_CAPABILITIES.decisionAutonomy,
    'project-integrations': KNOWN_CAPABILITIES.projectIntegrations,
    'external-activity': KNOWN_CAPABILITIES.externalActivity,
    'external-activity-cards': KNOWN_CAPABILITIES.externalActivityCards,
} as const satisfies Readonly<Record<string, CapabilityRef>>;

export const MockCapabilityName = z.enum(
    Object.keys(MOCK_CAPABILITIES) as [keyof typeof MOCK_CAPABILITIES, ...(keyof typeof MOCK_CAPABILITIES)[]],
);
export type MockCapabilityName = z.infer<typeof MockCapabilityName>;

export const ALL_CAPABILITY_NAMES: readonly MockCapabilityName[] = MockCapabilityName.options;

/** The `full` profile: everything but malware scanning, the opt-in decision board and the opt-in external action log (the legacy feed stays available for conformance). */
export const FULL_CAPABILITY_NAMES: readonly MockCapabilityName[] = ALL_CAPABILITY_NAMES.filter(
    (name) =>
        name !== 'file-scanning' &&
        name !== 'decisions' &&
        name !== 'decision-autonomy' &&
        name !== 'external-activity' &&
        name !== 'external-activity-cards' &&
        name !== 'project-integrations',
);

/**
 * The `reborn` profile: only what the Reborn engine has (its specs/app/integration.md), so the UI shows what a real
 * engine will: its tasks, onboarding, uploads for chat and onboarding, its Wallet, its project brief, and passive scheduler status.
 */
export const REBORN_CAPABILITY_NAMES: readonly MockCapabilityName[] = [
    'tasks',
    'files',
    'chat-attachments',
    'onboarding',
    'wallet',
    'project-brief',
    'scheduler-status',
    'engine-update-priority',
    'engine-update-manual',
];

export const MOCK_PROFILES = ['reborn', 'full'] as const;
export type MockProfile = (typeof MOCK_PROFILES)[number];

export const PROFILE_CAPABILITY_NAMES: Readonly<Record<MockProfile, readonly MockCapabilityName[]>> = {
    reborn: REBORN_CAPABILITY_NAMES,
    full: FULL_CAPABILITY_NAMES,
};

/** `MOCK_VOICE`: both voice capabilities on top of `capabilities`, each once. */
export function withVoice(capabilities: readonly CapabilityRef[]): readonly CapabilityRef[] {
    const voice = [KNOWN_CAPABILITIES.voiceInput, KNOWN_CAPABILITIES.voiceOutput];
    return [...capabilities.filter((ref) => !voice.some(({ id }) => id === ref.id)), ...voice];
}

export function capabilitiesFor(names: readonly MockCapabilityName[]): readonly CapabilityRef[] {
    return [...new Set(names)].map((name) => MOCK_CAPABILITIES[name]);
}

/** `MOCK_CAPABILITIES`: comma-separated names, or `none`. Problems name the entry, never its value. */
export function parseCapabilityList(
    text: string,
    problem: (message: string) => void,
): readonly MockCapabilityName[] | undefined {
    if (text.trim() === 'none') return [];
    const names: MockCapabilityName[] = [];
    const invalid: number[] = [];
    text.split(',').forEach((entry, index) => {
        const name = MockCapabilityName.safeParse(entry.trim());
        if (name.success) names.push(name.data);
        else invalid.push(index + 1);
    });
    for (const index of invalid) problem(`entry ${String(index)} must be one of ${ALL_CAPABILITY_NAMES.join(', ')}`);
    return invalid.length === 0 ? Object.freeze([...new Set(names)]) : undefined;
}

/**
 * What `files@1` accepts: knowledge is limited to documents an agent can read, like a real engine's ingestion would
 * be, and to 10 MiB; every other purpose takes any type up to the contract's `MAX_FILE_BYTES`.
 */
export const MOCK_UPLOAD_POLICIES: FileUploadPolicies = {
    knowledge: {
        maxBytes: 10 * 1024 * 1024,
        accept: [
            '.pdf',
            '.txt',
            '.md',
            '.markdown',
            '.csv',
            '.json',
            '.html',
            '.htm',
            '.docx',
            '.odt',
            '.rtf',
            'application/pdf',
            'text/*',
            'application/json',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.oasis.opendocument.text',
        ],
    },
};
