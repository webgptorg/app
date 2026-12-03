import type { EngineId, HeartbeatAck, LinkCode, OwnerSetupCommitment } from '@ptbk/protocol';
import {
    HEARTBEAT_SIGNATURE_HEADER,
    REGISTER_PATH,
    buildHeartbeat,
    buildHeartbeatV2,
    createWebCryptoSigner,
    encodeBase64Url,
    deriveEngineId,
    generateEd25519KeyPair,
    SIGNING_CONTEXT,
    UNLINK_SIGNATURE_HEADER,
    buildUnlinkRequest,
    ed25519SignatureFromBytes,
    heartbeatPath,
    newUnlinkNonce,
    signHeartbeat,
    signRegistration,
    signUnlink,
    signingInput,
    unlinkPath,
} from '@ptbk/protocol';
import type { Signer } from '@ptbk/protocol';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestContext, post } from '../testing/context';
import { WaitTimeout, jsonAnswer, problemAnswer, startFakeDashboard, suspendedAnswer } from './dashboard';
import type { FakeDashboard, FakeDashboardOptions } from './dashboard';

const ctx = createTestContext();

afterEach(async () => {
    await ctx.closeAll();
});

async function dashboard(options?: FakeDashboardOptions): Promise<FakeDashboard> {
    return ctx.use(await startFakeDashboard(ctx, options));
}

async function signer(): Promise<Signer> {
    return createWebCryptoSigner(await generateEd25519KeyPair({ extractable: false }));
}

async function register(target: FakeDashboard, key: Signer, linkCode: LinkCode) {
    const request = await signRegistration(key, { linkCode, engineVersion: '1.0.0' as never, mode: 'tunnel' });
    return post(`${target.url}${REGISTER_PATH}`, JSON.stringify(request), ctx.ca.certPem);
}

function code(body: string): unknown {
    return (JSON.parse(body) as { code?: unknown }).code;
}

async function beat(target: FakeDashboard, key: Signer, engineId: EngineId, seq: number, ts = new Date()) {
    const body = buildHeartbeat({
        engineId,
        seq,
        ts: ts.toISOString().replace(/\.\d{3}Z$/, 'Z') as never,
        version: '1.0.0' as never,
        uptimeS: 1,
        diskPct: 41,
        ramPct: 55,
        cpuLoad: 'low',
        update: 'none',
        agents: 0,
        members: 1,
    });
    return post(`${target.url}${heartbeatPath(engineId)}`, body, ctx.ca.certPem, {
        [HEARTBEAT_SIGNATURE_HEADER]: await signHeartbeat(key, body),
    });
}

async function beatV2(target: FakeDashboard, key: Signer, engineId: EngineId, seq: number, acks: HeartbeatAck[]) {
    const body = buildHeartbeatV2({
        engineId,
        seq,
        ts: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') as never,
        version: '1.0.0' as never,
        uptimeS: 1,
        diskPct: 41,
        ramPct: 55,
        cpuLoad: 'low',
        update: 'none',
        agents: 0,
        members: 1,
        accessRequests: 0,
        acks,
    });
    return post(`${target.url}${heartbeatPath(engineId)}`, body, ctx.ca.certPem, {
        [HEARTBEAT_SIGNATURE_HEADER]: await signHeartbeat(key, body),
    });
}

describe('the fake dashboard', () => {
    it('answers heartbeat v2 with queued revocations until a beat acks them', async () => {
        const target = await dashboard();
        const key = await signer();
        const engineId = await deriveEngineId(key.publicKey());
        await register(target, key, target.issueLinkCode());
        expect(JSON.parse((await beatV2(target, key, engineId, 1, [])).body)).toEqual({ v: 1, revocations: [] });
        const id = 'revocation-0123456789';
        target.queueRevocation(engineId, id, 'token');
        expect(JSON.parse((await beatV2(target, key, engineId, 2, [])).body)).toEqual({ v: 1, revocations: ['token'] });
        const acked = await beatV2(target, key, engineId, 3, [{ id, outcome: 'not-found' }]);
        expect(JSON.parse(acked.body)).toEqual({ v: 1, revocations: [] });
        expect((await beat(target, key, engineId, 4)).status).toBe(204);
    });

    it('registers like the dashboard: once per link code, idempotent in the organisation', async () => {
        const target = await dashboard();
        const key = await signer();
        const engineId = await deriveEngineId(key.publicKey());
        const first = await register(target, key, target.issueLinkCode());
        expect(first.status).toBe(200);
        expect(first.contentType).toBe('application/json');
        expect(JSON.parse(first.body)).toEqual({
            engineId,
            hostname: `${engineId}.engine.localhost`,
            relays: ['relay-a.conformance.invalid'],
            memberKey: encodeBase64Url(target.memberSigner.publicKey()),
            ownerSetupCommitment: null,
        });
        const commitment = 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA' as OwnerSetupCommitment;
        const linkCode = target.issueLinkCode(undefined, commitment);
        const relinked = await register(target, key, linkCode);
        expect([
            relinked.status,
            (JSON.parse(relinked.body) as { ownerSetupCommitment?: unknown }).ownerSetupCommitment,
        ]).toEqual([200, commitment]);
        const reused = await register(target, key, linkCode);
        expect([reused.status, code(reused.body), reused.contentType]).toEqual([
            401,
            'invalid-link-code',
            'application/problem+json',
        ]);
        const elsewhere = await register(target, key, target.issueLinkCode('org-other'));
        expect([elsewhere.status, code(elsewhere.body)]).toEqual([409, 'engine-exists']);
        target.suspend(engineId);
        target.suspend('a'.repeat(26) as EngineId);
        const suspended = await register(target, key, target.issueLinkCode());
        expect([suspended.status, code(suspended.body)]).toEqual([403, 'engine-suspended']);
        expect(target.registrations.map((entry) => entry.answer.status)).toEqual([200, 200, 401, 409, 403]);
        expect(target.registrations[0]).toMatchObject({ signatureValid: true, engineId, contentType: null });
    });

    it('refuses what the dashboard refuses', async () => {
        const target = await dashboard({ relays: ['relay-b.localhost' as never] });
        const key = await signer();
        const valid = await signRegistration(key, {
            linkCode: target.issueLinkCode(),
            engineVersion: '1.0.0' as never,
            mode: 'tunnel',
        });
        const url = `${target.url}${REGISTER_PATH}`;
        const forged = await post(url, JSON.stringify({ ...valid, mode: 'direct' }), ctx.ca.certPem);
        expect([forged.status, code(forged.body)]).toEqual([401, 'bad-signature']);
        expect((await post(url, 'not json', ctx.ca.certPem)).status).toBe(400);
        expect((await post(url, JSON.stringify({ ...valid, extra: 1 }), ctx.ca.certPem)).status).toBe(400);
        expect((await post(url, ' '.repeat(5000), ctx.ca.certPem)).status).toBe(413);
        expect((await post(`${target.url}/elsewhere`, '', ctx.ca.certPem)).status).toBe(404);
        const unknown = await register(target, key, 'a'.repeat(25).concat('a') as LinkCode);
        expect(code(unknown.body)).toBe('invalid-link-code');
        expect(JSON.parse((await register(target, key, target.issueLinkCode())).body)).toMatchObject({
            relays: ['relay-b.localhost'],
        });
    });

    it('verifies heartbeats over the exact bytes and answers like D-05', async () => {
        const target = await dashboard();
        const key = await signer();
        const engineId = await deriveEngineId(key.publicKey());
        expect((await beat(target, key, engineId, 1)).status).toBe(404);
        await register(target, key, target.issueLinkCode());
        expect((await beat(target, key, engineId, 5)).status).toBe(204);
        expect(code((await beat(target, key, engineId, 5)).body)).toBe('replayed-seq');
        const stale = await beat(target, key, engineId, 6, new Date(Date.now() - 600_000));
        expect([stale.status, code(stale.body)]).toEqual([401, 'stale-timestamp']);
        expect(JSON.parse(stale.body)).toHaveProperty('serverTime');
        const other = await signer();
        expect(code((await beat(target, other, engineId, 7)).body)).toBe('bad-signature');
        const unsigned = await post(`${target.url}${heartbeatPath(engineId)}`, '{}', ctx.ca.certPem);
        expect(code(unsigned.body)).toBe('bad-signature-header');
        expect((await post(`${target.url}/v1/engines/nope/heartbeat`, '{}', ctx.ca.certPem)).status).toBe(404);
        target.suspend(engineId);
        expect(code((await beat(target, key, engineId, 8)).body)).toBe('engine-suspended');
        expect(target.heartbeats.map((entry) => entry.verification?.kind ?? null)).toEqual([
            null,
            'accepted',
            'replayed-seq',
            'stale-ts',
            'bad-signature',
            'bad-signature-header',
            null,
            'accepted',
        ]);
    });

    it('maps the remaining verdicts and takes scripted answers', async () => {
        const target = await dashboard({
            onRegister: (entry) => (entry.request?.mode === 'direct' ? jsonAnswer(200, { scripted: true }) : undefined),
            onHeartbeat: (entry) => (entry.rawBody.includes('"seq":9') ? problemAnswer(503, 'unavailable') : undefined),
        });
        const key = await signer();
        const engineId = await deriveEngineId(key.publicKey());
        const direct = await signRegistration(key, {
            linkCode: target.issueLinkCode(),
            engineVersion: '1.0.0' as never,
            mode: 'direct',
        });
        const scripted = await post(`${target.url}${REGISTER_PATH}`, JSON.stringify(direct), ctx.ca.certPem);
        expect(JSON.parse(scripted.body)).toEqual({ scripted: true });
        await register(target, key, target.issueLinkCode());
        expect((await beat(target, key, engineId, 9)).status).toBe(503);
        // A scripted refusal leaves the replay window where it was.
        expect((await beat(target, key, engineId, 9)).status).toBe(503);
        const garbage = await post(`${target.url}${heartbeatPath(engineId)}`, 'x', ctx.ca.certPem, {
            [HEARTBEAT_SIGNATURE_HEADER]: await signHeartbeat(key, new TextEncoder().encode('x')),
        });
        expect(code(garbage.body)).toBe('invalid-body');
        const foreign = await deriveEngineId((await signer()).publicKey());
        const body = buildHeartbeat({
            engineId: foreign,
            seq: 10,
            ts: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') as never,
            version: '1.0.0' as never,
            uptimeS: 1,
            diskPct: 0,
            ramPct: 0,
            cpuLoad: 'low',
            update: 'none',
            agents: 0,
            members: 0,
        });
        const mismatch = await post(`${target.url}${heartbeatPath(engineId)}`, body, ctx.ca.certPem, {
            [HEARTBEAT_SIGNATURE_HEADER]: await signHeartbeat(key, body),
        });
        expect(code(mismatch.body)).toBe('engine-mismatch');
    });

    it('answers 500 when a script throws', async () => {
        const target = await dashboard({
            onRegister: () => {
                throw new Error('script broke');
            },
        });
        expect((await register(target, await signer(), target.issueLinkCode())).status).toBe(500);
    });

    it('waits for what a check needs, and gives up with a reason', async () => {
        const target = await dashboard();
        const waiting = target.waitFor(() => target.registrations.at(0), 5000, ctx.signal);
        await register(target, await signer(), target.issueLinkCode());
        expect((await waiting).answer.status).toBe(200);
        await expect(target.waitFor(() => undefined, 20, ctx.signal)).rejects.toThrow(WaitTimeout);
        const controller = new AbortController();
        const aborted = target.waitFor(() => undefined, 5000, controller.signal);
        controller.abort(new Error('stop'));
        await expect(aborted).rejects.toThrow('stop');
        await expect(
            target.waitFor(
                () => {
                    throw new Error('selector broke');
                },
                5000,
                ctx.signal,
            ),
        ).rejects.toThrow('selector broke');
    });
});

describe('the fake dashboard as the reference for unlink (ADR 0028)', () => {
    async function registered() {
        const target = await dashboard();
        const key = await signer();
        await register(target, key, target.issueLinkCode());
        const engineId = await deriveEngineId(key.publicKey());
        const body = (tsMs = Date.now()) =>
            buildUnlinkRequest({
                engineId,
                ts: new Date(tsMs).toISOString().replace(/\.\d{3}Z$/, 'Z') as never,
                nonce: newUnlinkNonce(ctx.random),
            });
        const send = async (raw: Uint8Array, signature: string) => {
            const answer = await post(`${target.url}${unlinkPath(engineId)}`, raw, ctx.ca.certPem, {
                [UNLINK_SIGNATURE_HEADER]: signature,
            });
            const parsed: unknown = answer.status === 200 ? JSON.parse(answer.body) : code(answer.body);
            return [answer.status, parsed];
        };
        return { target, key, engineId, body, send, origin: new URL(target.url).origin };
    }

    it('accepts a valid unlink once, refuses its replay and then answers heartbeats with reason removed', async () => {
        const { target, key, engineId, body, send, origin } = await registered();
        const raw = body();
        const signature = await signUnlink(key, origin, raw);
        expect(await send(raw, signature)).toEqual([200, { v: 1, removed: true }]);
        expect(await send(raw, signature)).toEqual([409, 'replayed-nonce']);
        expect(target.unlinks.map((unlink) => unlink.verification?.kind)).toEqual(['accepted', 'accepted']);
        expect(target.unlinks[0]?.nonce).not.toBeNull();
        const refused = await beat(target, key, engineId, 1);
        expect([refused.status, JSON.parse(refused.body)]).toEqual([
            403,
            expect.objectContaining({ code: 'engine-suspended', reason: 'removed' }),
        ]);
        expect(code((await register(target, key, target.issueLinkCode())).body)).toBe('engine-suspended');
    });

    it('refuses an unlink signed by another key, for another origin or under another context', async () => {
        const { key, body, send, origin } = await registered();
        const raw = body();
        expect(await send(raw, await signUnlink(await signer(), origin, raw))).toEqual([401, 'bad-signature']);
        expect(await send(raw, await signUnlink(key, 'https://app.ptbk.io', raw))).toEqual([401, 'bad-signature']);
        expect(await send(raw, await signHeartbeat(key, raw))).toEqual([401, 'bad-signature']);
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
        const registration = await key.sign(signingInput(SIGNING_CONTEXT.register, origin, digest));
        expect(await send(raw, `ed25519=${ed25519SignatureFromBytes(registration)}`)).toEqual([401, 'bad-signature']);
        expect(await send(raw, 'ed25519=nope')).toEqual([401, 'bad-signature']);
        // None of them used the nonce up.
        expect(await send(raw, await signUnlink(key, origin, raw))).toEqual([200, { v: 1, removed: true }]);
    });

    it('refuses a stale timestamp either way, with serverTime, and a body that is not an UnlinkRequest', async () => {
        const { key, body, send, origin } = await registered();
        for (const offsetMs of [-180_000, 180_000]) {
            const raw = body(Date.now() + offsetMs);
            expect(await send(raw, await signUnlink(key, origin, raw))).toEqual([401, 'stale-timestamp']);
        }
        const loose = new TextEncoder().encode('{"v":1}');
        expect(await send(loose, await signUnlink(key, origin, loose))).toEqual([400, 'invalid-body']);
    });

    it('answers 404 for an engine it never registered, and takes scripted answers', async () => {
        const target = await dashboard({ onUnlink: () => problemAnswer(503, 'unavailable') });
        const key = await signer();
        const engineId = await deriveEngineId(key.publicKey());
        const raw = buildUnlinkRequest({
            engineId,
            ts: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') as never,
            nonce: newUnlinkNonce(ctx.random),
        });
        const headers = { [UNLINK_SIGNATURE_HEADER]: await signUnlink(key, new URL(target.url).origin, raw) };
        expect((await post(`${target.url}${unlinkPath(engineId)}`, raw, ctx.ca.certPem, headers)).status).toBe(503);
        expect(target.unlinks[0]?.verification).toBeNull();
        const plain = await dashboard();
        const unknown = await post(`${plain.url}${unlinkPath(engineId)}`, raw, ctx.ca.certPem, headers);
        expect([unknown.status, code(unknown.body)]).toEqual([404, 'not-found']);
        expect(plain.unlinks[0]?.nonce).toBe((JSON.parse(new TextDecoder().decode(raw)) as { nonce: string }).nonce);
        expect((await post(`${plain.url}${unlinkPath(engineId)}`, 'x', ctx.ca.certPem)).status).toBe(404);
        expect(plain.unlinks[1]?.nonce).toBeNull();
    });

    it('says why an engine is refused: removed or suspended', async () => {
        const target = await dashboard();
        const key = await signer();
        await register(target, key, target.issueLinkCode());
        const engineId = await deriveEngineId(key.publicKey());
        target.suspend(engineId);
        expect(JSON.parse((await beat(target, key, engineId, 1)).body)).toMatchObject({ reason: 'suspended' });
        target.remove(engineId);
        expect(JSON.parse((await beat(target, key, engineId, 2)).body)).toMatchObject({ reason: 'removed' });
        target.remove('a'.repeat(26) as EngineId);
        expect(JSON.parse(suspendedAnswer('removed').body ?? '')).toMatchObject({
            code: 'engine-suspended',
            reason: 'removed',
        });
    });
});
