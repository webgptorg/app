import type { Ed25519PublicKey, EngineId, Hostname, Timestamp } from '@ptbk/protocol';

/** The engine's identity as the dashboard confirmed it, and where it registered. */
export interface Registration {
    /** The dashboard's origin, `https://…`; heartbeats go there too. */
    readonly dashboardUrl: string;
    readonly engineId: EngineId;
    /** `<engineId>.<engine domain>`. */
    readonly hostname: Hostname;
    /** The relays to dial, 1 to `MAX_RELAYS`. */
    readonly relays: readonly Hostname[];
    /**
     * The dashboard member key (base64url), pinned at registration: it signs access tickets and member revocations
     * (ADR 0018). `null` from a dashboard without teams, and for registrations stored before it existed.
     */
    readonly memberKey: Ed25519PublicKey | null;
}

/**
 * The dashboard told this identity that it was removed, for good (ADR 0028): the engine stops heartbeats and tunnels
 * until the operator links the server again, which makes a new identity. Kept per engine ID, so a removal recorded for
 * an older key never stops the current one.
 */
export interface Removal {
    readonly engineId: EngineId;
    /** The dashboard's origin that answered `reason: removed` or accepted the unlink. */
    readonly dashboardUrl: string;
    readonly removedAt: Timestamp;
}

export interface RegistrationStore {
    /** Null when the engine has never registered. */
    load(): Promise<Registration | null>;
    save(registration: Registration): Promise<void>;
    /** Null when no removal was recorded. */
    loadRemoval(): Promise<Removal | null>;
    saveRemoval(removal: Removal): Promise<void>;
    /** Forgets the registration and the removal, before the engine links again under a new identity. */
    forget(): Promise<void>;
}
