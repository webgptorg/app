import type {
    Bytes,
    Ed25519PublicKey,
    EngineId,
    Hostname,
    HeartbeatVerification,
    LinkCode,
    OwnerSetupCommitment,
    RegisterEngineResponse,
    RegistrationErrorCode,
    UnlinkVerification,
} from '@ptbk/protocol';
import {
    HEARTBEAT_SIGNATURE_HEADER,
    REGISTER_PATH,
    RegisterEngineRequest,
    Timestamp,
    UNLINK_NONCE_LIFETIME_MS,
    UNLINK_SIGNATURE_HEADER,
    defaultHostname,
    deriveEngineId,
    ed25519PublicKeyToBytes,
    generateLinkCode,
    heartbeatPath,
    unlinkPath,
    verifyHeartbeat,
    verifyRegistration,
    verifyUnlink,
} from '@ptbk/protocol';

import type { Clock } from '../domain/clock';
import type {
    DashboardApi,
    DashboardProblem,
    HeartbeatCall,
    RegisterCall,
    UnlinkCall,
} from '../domain/dashboard/dashboard-api';
import { createSeededRandom } from './seeded-random';

/**
 * A stand-in for D-03 and D-05: it checks every registration with C-03's `verifyRegistration`, every heartbeat with
 * C-03's `verifyHeartbeat` and every unlink with `verifyUnlink` and a nonce set (ADR 0028), so a signing bug in the
 * mock fails the test. Behaviour follows the C-03 and D-03 briefs: one `invalid-link-code` for unknown and used codes,
 * idempotent re-registration of a key in the same organisation, `engine-exists` across organisations,
 * `engine-suspended` with its `reason`, a per-organisation engine limit.
 */
export interface FakeDashboard {
    /** The dashboard in memory, as the domain sees it through the port. */
    readonly api: DashboardApi;
    /** The same dashboard over HTTP semantics (status codes, problem+json), for the fetch adapter. */
    readonly fetch: typeof fetch;
    /** With a commitment, the registration that redeems the code hands it over, as a pairing tab's would (ADR 0023). */
    issueLinkCode(org: string, ownerSetupCommitment?: OwnerSetupCommitment): LinkCode;
    /** A platform suspension: `reason: suspended`. */
    suspend(engineId: EngineId): void;
    /** Removed in the dashboard, for good: `reason: removed`. */
    remove(engineId: EngineId): void;
    setEngineLimit(org: string, limit: number): void;
    /** Every registration request as received, after the strict schema. */
    readonly registerRequests: readonly RegisterEngineRequest[];
    /** Every heartbeat as received, with the dashboard's verdict. */
    readonly heartbeats: readonly ReceivedHeartbeat[];
    /** Every unlink of a registered engine as received, with the reference verdict and the status answered. */
    readonly unlinks: readonly ReceivedUnlink[];
    /** The registry row for an engine: organisation, version and mode as last registered. */
    engine(engineId: EngineId): StoredEngine | undefined;
    /** Replaces the next answers to registration (one per call; `null` answers normally). */
    overrideRegister(answer: ((request: RegisterEngineRequest) => RegisterAnswer) | null): void;
    /** While true, every call fails as if the network were down. */
    unreachable: boolean;
    /** Leave `serverTime` out of `stale-timestamp` problems. */
    omitServerTime: boolean;
    /** Sends a signed member revocation in every v2 reply to that engine until a heartbeat acks `id`. */
    queueRevocation(engineId: EngineId, id: string, token: string): void;
}

export interface ReceivedHeartbeat {
    readonly engineId: EngineId;
    readonly rawBody: Bytes;
    readonly signature: string | null;
    readonly verification: HeartbeatVerification;
}

export interface ReceivedUnlink {
    readonly engineId: EngineId;
    readonly rawBody: Bytes;
    readonly signature: string | null;
    readonly verification: UnlinkVerification;
    readonly status: number;
}

export interface StoredEngine {
    readonly org: string;
    readonly publicKey: Bytes;
    readonly engineVersion: string;
    readonly mode: string;
    readonly suspended: boolean;
    /** Removed for good; a removed engine is suspended too. */
    readonly removed: boolean;
}

/** A raw answer: status and JSON body (or text, to send something that is not JSON). */
export interface RegisterAnswer {
    readonly status: number;
    readonly body: unknown;
}

export interface FakeDashboardOptions {
    readonly clock: Clock;
    readonly engineDomain: Hostname;
    readonly relays: readonly Hostname[];
    /** Added to the engine's clock to get the dashboard's: tests of clock skew. */
    readonly clockOffsetMs?: number;
    /** The member key's public half to send at registration; without it, like a dashboard without teams. */
    readonly memberKey?: Ed25519PublicKey;
    /** The dashboard's own origin, which an unlink is signed for. Default `https://dashboard.ptbk.test`. */
    readonly origin?: string;
}

const PROBLEM_STATUS: Readonly<Record<RegistrationErrorCode, number>> = {
    'invalid-link-code': 401,
    'bad-signature': 401,
    'engine-exists': 409,
    'engine-suspended': 403,
    'engine-limit': 402,
    'not-entitled': 403,
    'rate-limited': 429,
};

const DEFAULT_ORIGIN = 'https://dashboard.ptbk.test';

function problem(status: number, code: string, extra: Record<string, unknown> = {}): RegisterAnswer {
    return { status, body: { type: 'about:blank', title: code, status, code, ...extra } };
}

function suspendedProblem(engine: StoredEngine): RegisterAnswer {
    return problem(403, 'engine-suspended', { reason: engine.removed ? 'removed' : 'suspended' });
}

const UNLINK_ANSWER: Readonly<Record<Exclude<UnlinkVerification['kind'], 'stale-ts' | 'accepted'>, [number, string]>> =
    {
        'bad-signature-header': [401, 'bad-signature'],
        'bad-signature': [401, 'bad-signature'],
        'invalid-body': [400, 'invalid-body'],
        'engine-mismatch': [400, 'invalid-body'],
    };

const HEARTBEAT_ANSWER: Readonly<Record<Exclude<HeartbeatVerification['kind'], 'stale-ts'>, [number, string]>> = {
    accepted: [204, ''],
    'bad-signature-header': [401, 'bad-signature'],
    'bad-signature': [401, 'bad-signature'],
    'invalid-body': [400, 'invalid-body'],
    'engine-mismatch': [400, 'engine-mismatch'],
    'replayed-seq': [409, 'replayed-seq'],
};

export function createFakeDashboard(options: FakeDashboardOptions): FakeDashboard {
    const random = createSeededRandom(7);
    const linkCodes = new Map<
        string,
        { readonly org: string; used: boolean; readonly ownerSetupCommitment: OwnerSetupCommitment | null }
    >();
    const engines = new Map<EngineId, StoredEngine>();
    const lastSeq = new Map<EngineId, number>();
    const limits = new Map<string, number>();
    const registerRequests: RegisterEngineRequest[] = [];
    const heartbeats: ReceivedHeartbeat[] = [];
    let registerOverride: ((request: RegisterEngineRequest) => RegisterAnswer) | null = null;
    const revocations = new Map<EngineId, Map<string, string>>();

    async function register(json: unknown): Promise<RegisterAnswer> {
        const parsed = RegisterEngineRequest.safeParse(json);
        if (!parsed.success) return problem(400, 'invalid-request');
        const request = parsed.data;
        registerRequests.push(request);
        if (registerOverride !== null) return registerOverride(request);
        if (!verifyRegistration(request)) return problem(401, 'bad-signature');
        const code = linkCodes.get(request.linkCode);
        if (code === undefined || code.used) return problem(PROBLEM_STATUS['invalid-link-code'], 'invalid-link-code');
        const publicKey = ed25519PublicKeyToBytes(request.enginePublicKey);
        const engineId = await deriveEngineId(publicKey);
        const existing = engines.get(engineId);
        if (existing !== undefined && existing.org !== code.org) return problem(409, 'engine-exists');
        if (existing?.suspended === true) return suspendedProblem(existing);
        const inOrg = [...engines.values()].filter((engine) => engine.org === code.org).length;
        if (existing === undefined && inOrg >= (limits.get(code.org) ?? Infinity)) {
            return problem(PROBLEM_STATUS['engine-limit'], 'engine-limit');
        }
        code.used = true;
        engines.set(engineId, {
            org: code.org,
            publicKey,
            engineVersion: request.engineVersion,
            mode: request.mode,
            suspended: false,
            removed: false,
        });
        const response: RegisterEngineResponse = {
            engineId,
            hostname: defaultHostname(engineId, options.engineDomain),
            relays: [...options.relays],
            memberKey: options.memberKey ?? null,
            ownerSetupCommitment: code.ownerSetupCommitment,
        };
        return { status: 200, body: response };
    }

    function serverNow(): Timestamp {
        const ms = options.clock.nowMs() + (options.clockOffsetMs ?? 0);
        return Timestamp.parse(new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'));
    }

    async function heartbeat(engineId: EngineId, rawBody: Bytes, signature: string | null): Promise<RegisterAnswer> {
        const engine = engines.get(engineId);
        if (engine === undefined) return problem(404, 'not-found');
        if (engine.suspended) return suspendedProblem(engine);
        const verification = await verifyHeartbeat({
            rawBody,
            signatureHeader: signature,
            engineId,
            publicKey: engine.publicKey,
            lastSeq: lastSeq.get(engineId) ?? null,
            now: serverNow(),
        });
        heartbeats.push({ engineId, rawBody: rawBody.slice(), signature, verification });
        if (verification.kind === 'accepted') {
            lastSeq.set(engineId, verification.heartbeat.seq);
            if (verification.heartbeat.v === 1) return { status: 204, body: null };
            const queued = revocations.get(engineId) ?? new Map<string, string>();
            for (const { id } of verification.heartbeat.acks) queued.delete(id);
            return { status: 200, body: { v: 1, revocations: [...queued.values()] } };
        }
        if (verification.kind === 'stale-ts') {
            return problem(401, 'stale-timestamp', fake.omitServerTime ? {} : { serverTime: verification.serverTime });
        }
        const [status, code] = HEARTBEAT_ANSWER[verification.kind];
        return problem(status, code);
    }

    // Seen nonces per engine with when they were seen, kept as long as the dashboard keeps them.
    const nonces = new Map<string, number>();
    const unlinks: ReceivedUnlink[] = [];

    async function unlink(engineId: EngineId, rawBody: Bytes, signature: string | null): Promise<RegisterAnswer> {
        const engine = engines.get(engineId);
        if (engine === undefined) return problem(404, 'not-found');
        const now = serverNow();
        const verification = await verifyUnlink({
            rawBody,
            signatureHeader: signature,
            engineId,
            publicKey: engine.publicKey,
            origin: options.origin ?? DEFAULT_ORIGIN,
            now,
        });
        const answer = unlinkAnswer(engineId, engine, verification, Date.parse(now));
        unlinks.push({ engineId, rawBody: rawBody.slice(), signature, verification, status: answer.status });
        return answer;
    }

    function unlinkAnswer(
        engineId: EngineId,
        engine: StoredEngine,
        verification: UnlinkVerification,
        nowMs: number,
    ): RegisterAnswer {
        switch (verification.kind) {
            case 'accepted': {
                for (const [seen, at] of nonces) if (nowMs - at > UNLINK_NONCE_LIFETIME_MS) nonces.delete(seen);
                const key = `${engineId}:${verification.request.nonce}`;
                if (nonces.has(key)) return problem(409, 'replayed-nonce');
                nonces.set(key, nowMs);
                engines.set(engineId, { ...engine, suspended: true, removed: true });
                return { status: 200, body: { v: 1, removed: true } };
            }
            case 'stale-ts':
                return problem(401, 'stale-timestamp', { serverTime: verification.serverTime });
            case 'bad-signature-header':
            case 'bad-signature':
            case 'invalid-body':
            case 'engine-mismatch': {
                const [status, code] = UNLINK_ANSWER[verification.kind];
                return problem(status, code);
            }
        }
    }

    function problemOf(body: unknown): DashboardProblem {
        const { code, serverTime, reason } = body as { code: string; serverTime?: Timestamp; reason?: 'removed' };
        return { code, serverTime: serverTime ?? null, reason: reason ?? null };
    }

    const api: DashboardApi = {
        async register(request): Promise<RegisterCall> {
            if (fake.unreachable) return { kind: 'unavailable', status: null };
            const answer = await register(JSON.parse(JSON.stringify(request)));
            if (answer.status >= 200 && answer.status < 300) {
                return { kind: 'ok', response: answer.body as RegisterEngineResponse };
            }
            return { kind: 'problem', status: answer.status, problem: problemOf(answer.body) };
        },
        async heartbeat(engineId, rawBody, signature): Promise<HeartbeatCall> {
            if (fake.unreachable) return { kind: 'unavailable' };
            const answer = await heartbeat(engineId, rawBody, signature);
            if (answer.status >= 200 && answer.status < 300) {
                const body = answer.body as { readonly revocations?: readonly string[] } | null;
                return { kind: 'accepted', status: answer.status, revocations: body?.revocations ?? [] };
            }
            return { kind: 'refused', status: answer.status, problem: problemOf(answer.body) };
        },
        async unlink(engineId, rawBody, signature): Promise<UnlinkCall> {
            if (fake.unreachable) return { kind: 'unavailable', status: null };
            const answer = await unlink(engineId, rawBody, signature);
            if (answer.status === 200) return { kind: 'removed', status: 200 };
            return { kind: 'problem', status: answer.status, problem: problemOf(answer.body) };
        },
    };

    const httpFetch: typeof fetch = async (input, init) => {
        if (fake.unreachable) throw new TypeError('fetch failed');
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        const raw = new Uint8Array(await request.arrayBuffer());
        let answer: RegisterAnswer;
        if (request.method === 'POST' && path === REGISTER_PATH) {
            let json: unknown;
            try {
                json = JSON.parse(new TextDecoder().decode(raw));
            } catch {
                json = undefined;
            }
            answer = await register(json);
        } else {
            const beating = [...engines.keys()].find((id) => heartbeatPath(id) === path);
            const unlinking = [...engines.keys()].find((id) => unlinkPath(id) === path);
            if (request.method !== 'POST') answer = problem(404, 'not-found');
            else if (beating !== undefined) {
                answer = await heartbeat(beating, raw, request.headers.get(HEARTBEAT_SIGNATURE_HEADER));
            } else if (unlinking !== undefined) {
                answer = await unlink(unlinking, raw, request.headers.get(UNLINK_SIGNATURE_HEADER));
            } else answer = problem(404, 'not-found');
        }
        if (answer.body === null) return new Response(null, { status: answer.status });
        const isProblem = answer.status >= 400;
        return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), {
            status: answer.status,
            headers: { 'content-type': isProblem ? 'application/problem+json' : 'application/json' },
        });
    };

    const fake: FakeDashboard = {
        api,
        fetch: httpFetch,
        issueLinkCode(org, ownerSetupCommitment) {
            const code = generateLinkCode(random);
            linkCodes.set(code, { org, used: false, ownerSetupCommitment: ownerSetupCommitment ?? null });
            return code;
        },
        suspend(engineId) {
            const engine = engines.get(engineId);
            if (engine !== undefined) engines.set(engineId, { ...engine, suspended: true });
        },
        remove(engineId) {
            const engine = engines.get(engineId);
            if (engine !== undefined) engines.set(engineId, { ...engine, suspended: true, removed: true });
        },
        setEngineLimit(org, limit) {
            limits.set(org, limit);
        },
        registerRequests,
        heartbeats,
        unlinks,
        engine: (engineId) => engines.get(engineId),
        overrideRegister(answer) {
            registerOverride = answer;
        },
        unreachable: false,
        omitServerTime: false,
        queueRevocation(engineId, id, token) {
            const queued = revocations.get(engineId) ?? new Map<string, string>();
            queued.set(id, token);
            revocations.set(engineId, queued);
        },
    };
    return fake;
}
