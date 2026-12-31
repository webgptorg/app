import { z } from 'zod';

/** Open on purpose: an engine may advertise capabilities this contract does not know yet, and clients ignore them. */
export const CapabilityId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
export type CapabilityId = z.infer<typeof CapabilityId>;

/**
 * One version of one capability (ADR 0016). Within a version, changes are additive; a breaking change is a new version
 * that an engine advertises next to the old one.
 */
export const CapabilityRef = z.strictObject({ id: CapabilityId, version: z.int().min(1) });
export type CapabilityRef = z.infer<typeof CapabilityRef>;

/** The capability versions this contract defines. */
export const KNOWN_CAPABILITIES = {
    runs: { id: 'runs', version: 1 },
    /** The engine's task inventory: definitions, occurrences and relations, read-only. */
    tasks: { id: 'tasks', version: 1 },
    files: { id: 'files', version: 1 },
    /** Attach a member's uploads to saved chat messages, even without the full Files inventory. */
    chatAttachments: { id: 'chat-attachments', version: 1 },
    triggers: { id: 'triggers', version: 1 },
    integrations: { id: 'integrations', version: 1 },
    /** Test conversations against an unsaved book; an engine without it simply has no live test chat in the editor. */
    testChat: { id: 'test-chat', version: 1 },
    /**
     * People invited by the organization ask for access with a dashboard ticket and an engine admin approves them; the
     * owner decides whether the dashboard may remove them again. Without it, members join only by invite link.
     */
    accessRequests: { id: 'access-requests', version: 1 },
    /**
     * The engine scans every new file for malware. Without it `FileMetadata.scan` is `null`, a `scan` filter matches
     * nothing, `byScan` counts zero, and the UI shows nothing about scanning.
     */
    fileScanning: { id: 'file-scanning', version: 1 },
    /**
     * Roles, invites, role changes and removals. Without it the engine has one level of access (everyone who can sign
     * in may do everything their permissions say), `GET /members` and `GET /me` still answer, and the UI shows no
     * members screen.
     */
    members: { id: 'members', version: 1 },
    /** Each signed-in member can read and change their own display name. */
    memberProfile: { id: 'member-profile', version: 1 },
    /** API tokens for programmatic access. */
    apiTokens: { id: 'api-tokens', version: 1 },
    /** The hash-chained audit log and its verification. */
    audit: { id: 'audit', version: 1 },
    /**
     * Editing an agent's Book in the UI: saving source, validating a draft and the revision history. Reading the
     * current source (`GET /agents/{agentId}/source`) stays in the core.
     */
    bookEditor: { id: 'book-editor', version: 1 },
    /**
     * Managing agents from forms: changing visibility or folder and restoring a deleted agent. The UI's agent wizard
     * and Settings tab need it; without it agents are created and changed through chat with the engine's own agents.
     */
    agentManagement: { id: 'agent-management', version: 1 },
    /**
     * Engine-driven onboarding: the engine's initializer asks its setup questions as prompts the UI renders, harness
     * sign-in included. An engine set up some other way (a terminal `ptbk init`) does not advertise it.
     */
    onboarding: { id: 'onboarding', version: 1 },
    /** The engine's Wallet: saved logins without secrets, agents' login requests, one-at-a-time add and update. */
    wallet: { id: 'wallet', version: 1 },
    /** Owner-only sign-in attachment of the live browser. General tab watching and help requests are separate. */
    walletSignIn: { id: 'wallet-sign-in', version: 1 },
    /** The owner-only native desktop fallback for a pending Wallet browser session. */
    walletDesktop: { id: 'wallet-desktop', version: 1 },
    /**
     * Live browser (draft, capabilities/live.ts): members watch the tab an agent works in, the owner takes it over or
     * signs in to a site in a fresh tab, and agents ask for help. No real environment advertises it yet.
     */
    browserTab: { id: 'browser-tab', version: 1 },
    /** Owner-created, private project browsing sessions, independent of agent work. */
    manualBrowser: { id: 'manual-browser', version: 1 },
    /**
     * Push-to-talk: the engine transcribes a short recorded clip into a draft for the composer. While it is advertised
     * the engine's `Permissions-Policy` allows `microphone=(self)`, and only then.
     */
    voiceInput: { id: 'voice-input', version: 1 },
    /** Spoken replies: the engine reads a message aloud in a format the browser can play. */
    voiceOutput: { id: 'voice-output', version: 1 },
    /**
     * The AI tools the project runs on (Claude Code, Codex, …): their status, a real check, and signing one in again or
     * with an API key from the browser, so a server never needs a terminal for it.
     */
    aiTools: { id: 'ai-tools', version: 1 },
    /** Named harness CRUD and installation, independent from the original status API. */
    aiToolManagement: { id: 'ai-tool-management', version: 1 },
    /** Current account usage meters, independently negotiated. */
    aiToolUsage: { id: 'ai-tool-usage', version: 1 },
    /**
     * Updates from the browser: the next UI check and the engine's update command in `GET /security`, and running the
     * normal UI check early. Without it those fields are `null` and the UI offers no "Check now".
     */
    updates: { id: 'updates', version: 1 },
    /** Prioritizes an eligible engine update independently of the signed UI loader. */
    engineUpdatePriority: { id: 'engine-update-priority', version: 1 },
    /** Approves and prioritizes one exact engine release under manual policy after passkey step-up. */
    engineUpdateManual: { id: 'engine-update-manual', version: 1 },
    /**
     * The engine's inbox (ADR 0027): items with their content for each member, unseen counts, and the owner's switch
     * for sending those counts in the heartbeat. Without it the UI shows no inbox and the heartbeat no `attention`.
     */
    notifications: { id: 'notifications', version: 1 },
    /** Chatter's project-wide status, shared by the Console and Home. */
    schedulerStatus: { id: 'scheduler-status', version: 1 },
    projectBrief: { id: 'project-brief', version: 1 },
    decisionAutonomy: { id: 'decision-autonomy', version: 1 },
    decisions: { id: 'decisions', version: 1 },
    externalActivity: { id: 'external-activity', version: 1 },
    /** Planned cards and separate immutable brief / execution history on the existing routes. */
    externalActivityCards: { id: 'external-activity-cards', version: 1 },
    projectIntegrations: { id: 'project-integrations', version: 1 },
} as const satisfies Readonly<Record<string, CapabilityRef>>;

export type KnownCapability = (typeof KNOWN_CAPABILITIES)[keyof typeof KNOWN_CAPABILITIES];

/**
 * Designed, not yet specified (docs/engine-integration/live-sessions.md): the names and routes are taken so nothing
 * else claims them, but no engine may advertise them until their design is agreed, and their routes answer 404
 * `capability-not-supported`. `browser-tab@1`, designed with them, is a known (draft) capability since 2026-11-20.
 */
export const RESERVED_CAPABILITIES = {
    /** Full-duplex voice in a chat (capabilities/live.ts). */
    liveAudio: { id: 'live-audio', version: 1 },
    /** Video next to the voice of a `live-audio@1` session; no routes of its own. */
    liveVideo: { id: 'live-video', version: 1 },
} as const satisfies Readonly<Record<string, CapabilityRef>>;

/** Whether `ref` is reserved, so its routes are inert on every engine for now. */
export function isReservedCapability(ref: CapabilityRef): boolean {
    return Object.values(RESERVED_CAPABILITIES).some(({ id, version }) => id === ref.id && version === ref.version);
}

/** `runs@1`: how capability versions are written in docs, OpenAPI and messages. */
export function capabilityLabel(ref: CapabilityRef): string {
    return `${ref.id}@${String(ref.version)}`;
}

/** Whether the engine advertises exactly this capability version; unknown IDs and other versions never match. */
export function supports(engineInfo: { readonly capabilities: readonly CapabilityRef[] }, ref: CapabilityRef): boolean {
    return engineInfo.capabilities.some(({ id, version }) => id === ref.id && version === ref.version);
}
