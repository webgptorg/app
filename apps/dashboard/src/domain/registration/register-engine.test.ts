import {
    createCryptoRandom,
    defaultHostname,
    Hostname,
    deriveEngineId,
    ed25519PublicKeyToBytes,
    EngineVersion,
    newOwnerSetupSecret,
    ownerSetupCommitment,
    RegisterEngineResponse,
    type LinkCode,
    type RegisterEngineRequest,
} from '@ptbk/protocol';
import { describe, expect, it } from 'vitest';

import { testOrgId } from '../../testing/billing-fixtures';
import { createTestEngine, TEST_ENGINE_DOMAIN, type TestEngine } from '../../testing/test-engine';
import {
    createTestRegistration as setup,
    REGISTRATION_START_MS as NOW,
    TEST_RELAYS as RELAYS,
} from '../../testing/test-registration';
import { sha256Hex } from '../auth/secrets';
import { LINK_CODE_TTL_MS } from './issue-link-code';

async function expectedResponse(engine: TestEngine): Promise<RegisterEngineResponse> {
    const engineId = await deriveEngineId(ed25519PublicKeyToBytes(engine.publicKey));
    return {
        engineId,
        hostname: defaultHostname(engineId, TEST_ENGINE_DOMAIN),
        relays: RELAYS,
        memberKey: null,
        ownerSetupCommitment: null,
    };
}

function newCommitment() {
    return ownerSetupCommitment(newOwnerSetupSecret(createCryptoRandom()));
}

describe('registerEngine', () => {
    it('sends an editable name hint only when first linking, without sending the account or email', async () => {
        const email = 'pavol@example.test';
        const t = setup({
            accountStore: {
                findUser: (id) =>
                    Promise.resolve({
                        id,
                        email,
                        emailVerifiedAt: NOW,
                        locale: 'en',
                        platformRole: 'none',
                        recoveredAt: null,
                        createdAt: NOW,
                        webauthnUserId: new Uint8Array(32),
                    }),
            },
        });
        const org = testOrgId();
        const engine = await createTestEngine();
        const first = await t.register(await engine.register(await t.issue(org)));
        expect(first).toMatchObject({ kind: 'registered', response: { ownerDisplayNameSuggestion: 'Pavol' } });
        expect(JSON.stringify(first)).not.toContain(email);
        const second = await t.register(await engine.register(await t.issue(org)));
        expect(second).toMatchObject({ kind: 'registered', relinked: true });
        if (second.kind === 'registered') expect(second.response).not.toHaveProperty('ownerDisplayNameSuggestion');
    });

    it('registers without a name hint when the dashboard account cannot be read', async () => {
        const t = setup({
            accountStore: { findUser: () => Promise.reject(new Error('Account store unavailable')) },
        });
        const org = testOrgId();
        const engine = await createTestEngine();
        const outcome = await t.register(await engine.register(await t.issue(org)));
        expect(outcome).toEqual({
            kind: 'registered',
            response: await expectedResponse(engine),
            orgId: org,
            relinked: false,
        });
    });

    it('links the engine to the link code organization and answers C-03’s response', async () => {
        const t = setup();
        const org = testOrgId();
        const engine = await createTestEngine();
        const code = await t.issue(org);
        const outcome = await t.register(await engine.register(code, { engineVersion: '1.2.3', mode: 'direct' }));
        expect(outcome).toEqual({
            kind: 'registered',
            response: await expectedResponse(engine),
            orgId: org,
            relinked: false,
        });
        expect(RegisterEngineResponse.parse(outcome.kind === 'registered' ? outcome.response : null)).toBeTruthy();
        expect(t.stores.state.engines.get(engine.engineId)).toMatchObject({
            orgId: org,
            publicKey: engine.publicKey,
            mode: 'direct',
            engineVersion: '1.2.3',
            status: 'active',
            createdAt: NOW,
        });
        expect(await t.unused(code)).toBe(false);
    });

    it('puts a new engine in a team named after its hostname, or its ID when the hostname is too long', async () => {
        const t = setup();
        const org = testOrgId();
        const engine = await createTestEngine();
        await t.register(await engine.register(await t.issue(org)));
        const [team] = await t.teams.list(org);
        expect(team).toMatchObject({
            name: defaultHostname(engine.engineId, TEST_ENGINE_DOMAIN),
            engineIds: [engine.engineId],
        });

        const long = setup({ engineDomain: Hostname.parse(`${'a'.repeat(40)}.engines.ptbk.test`) });
        const other = await createTestEngine();
        await long.register(await other.register(await long.issue(org)));
        expect((await long.teams.list(org))[0]?.name).toBe(other.engineId);
    });

    it('gives an engine registered before teams its team when it re-links', async () => {
        const t = setup();
        const org = testOrgId();
        const engine = await createTestEngine();
        await t.register(await engine.register(await t.issue(org)));
        t.teams.state.engineTeams.clear();
        t.teams.state.teams.clear();
        await t.register(await engine.register(await t.issue(org)));
        expect((await t.teams.list(org)).map((team) => team.engineIds)).toEqual([[engine.engineId]]);
    });

    it('logs the engine ID and the outcome, never the code or its hash', async () => {
        const t = setup();
        const engine = await createTestEngine();
        const code = await t.issue(testOrgId());
        await t.register(await engine.register(code));
        expect(t.logger.entries).toEqual([
            {
                level: 'info',
                event: 'engine.registration',
                fields: { outcome: 'registered', engineId: engine.engineId },
            },
        ]);
        const logged = JSON.stringify(t.logger.entries);
        expect(logged).not.toContain(code);
        expect(logged).not.toContain(await sha256Hex(code));
    });

    describe('owner setup commitment (ADR 0023)', () => {
        it('answers the code’s commitment once, to the engine that redeemed it', async () => {
            const t = setup();
            const commitment = await newCommitment();
            const code = await t.issue(testOrgId(), commitment);
            const engine = await createTestEngine();
            const first = await t.register(await engine.register(code));
            expect(first).toMatchObject({ kind: 'registered', response: { ownerSetupCommitment: commitment } });
            expect(await t.register(await engine.register(code))).toEqual({ kind: 'invalid-link-code' });
            const other = await createTestEngine();
            expect(await t.register(await other.register(code))).toEqual({ kind: 'invalid-link-code' });
            expect(JSON.stringify(t.logger.entries)).not.toContain(commitment);
        });

        it('gives a re-linking engine the new code’s commitment, or null when that code has none', async () => {
            const t = setup();
            const org = testOrgId();
            const engine = await createTestEngine();
            await t.register(await engine.register(await t.issue(org, await newCommitment())));
            const commitment = await newCommitment();
            expect(await t.register(await engine.register(await t.issue(org, commitment)))).toMatchObject({
                relinked: true,
                response: { ownerSetupCommitment: commitment },
            });
            expect(await t.register(await engine.register(await t.issue(org)))).toMatchObject({
                relinked: true,
                response: { ownerSetupCommitment: null },
            });
        });

        it('hands out nothing for an expired or a cancelled code', async () => {
            const t = setup();
            const org = testOrgId();
            const engine = await createTestEngine();
            const expired = await t.tryIssue(org, await newCommitment());
            t.clock.advance(LINK_CODE_TTL_MS);
            if (expired.kind !== 'issued') throw new Error('expected a code');
            expect(await t.register(await engine.register(expired.linkCode))).toEqual({ kind: 'invalid-link-code' });

            const cancelled = await t.tryIssue(org, await newCommitment());
            if (cancelled.kind !== 'issued') throw new Error('expected a code');
            await t.stores.linkCodes.cancel(org, cancelled.linkCodeId, t.clock.nowMs());
            expect(await t.register(await engine.register(cancelled.linkCode))).toEqual({ kind: 'invalid-link-code' });
            expect(
                [...t.stores.state.linkCodes.values()].find((code) => code.id === cancelled.linkCodeId)
                    ?.ownerSetupCommitment,
            ).toBeNull();
        });
    });

    it('refuses an expired code 30 days and 1 second after issuance', async () => {
        const t = setup();
        const engine = await createTestEngine();
        const code = await t.issue(testOrgId());
        t.clock.advance(LINK_CODE_TTL_MS + 1000);
        expect(await t.register(await engine.register(code))).toEqual({ kind: 'invalid-link-code' });
        expect(t.stores.state.engines.size).toBe(0);
    });

    it('refuses a used and an unknown code with the same outcome', async () => {
        const t = setup();
        const code = await t.issue(testOrgId());
        await t.register(await (await createTestEngine()).register(code));
        const second = await createTestEngine();
        expect(await t.register(await second.register(code))).toEqual({ kind: 'invalid-link-code' });
        const unknown = 'aaaaaaaaaaaaaaaaaaaaaaaaaa' as LinkCode;
        expect(await t.register(await second.register(unknown))).toEqual({ kind: 'invalid-link-code' });
        expect(t.stores.state.engines.has(second.engineId)).toBe(false);
    });

    it.each([
        [
            'a signature from another key',
            async (request: RegisterEngineRequest) => {
                const other = await createTestEngine();
                return { ...request, sig: (await other.register(request.linkCode)).sig };
            },
        ],
        [
            'mode changed after signing',
            (request: RegisterEngineRequest) => Promise.resolve({ ...request, mode: 'direct' as const }),
        ],
        [
            'engineVersion changed after signing',
            (request: RegisterEngineRequest) =>
                Promise.resolve({ ...request, engineVersion: EngineVersion.parse('9.9.9') }),
        ],
    ])('refuses %s with bad-signature and leaves the code unused', async (_, tamper) => {
        const t = setup();
        const code = await t.issue(testOrgId());
        const request = await tamper(await (await createTestEngine()).register(code));
        expect(await t.register(request)).toEqual({ kind: 'bad-signature' });
        expect(await t.unused(code)).toBe(true);
        expect(t.stores.state.engines.size).toBe(0);
        expect(t.logger.entries).toEqual([
            { level: 'info', event: 'engine.registration', fields: { outcome: 'bad-signature' } },
        ]);
    });

    it('re-registers the same key from the same organization idempotently, updating version and mode', async () => {
        const t = setup();
        const org = testOrgId();
        const engine = await createTestEngine();
        const first = await t.register(await engine.register(await t.issue(org)));
        t.clock.advance(1000);
        const code = await t.issue(org);
        const second = await t.register(await engine.register(code, { engineVersion: '2.0.0', mode: 'direct' }));
        expect(second).toEqual({ ...first, relinked: true });
        expect(first).toMatchObject({ relinked: false });
        expect(t.stores.state.engines.size).toBe(1);
        expect(t.stores.state.engines.get(engine.engineId)).toMatchObject({
            orgId: org,
            engineVersion: '2.0.0',
            mode: 'direct',
            createdAt: NOW,
            updatedAt: NOW + 1000,
        });
        expect(await t.unused(code)).toBe(false);
    });

    it('refuses the same key with another organization’s code and leaves that code unused', async () => {
        const t = setup();
        const engine = await createTestEngine();
        await t.register(await engine.register(await t.issue(testOrgId())));
        const foreign = await t.issue(testOrgId());
        expect(await t.register(await engine.register(foreign))).toEqual({ kind: 'engine-exists' });
        expect(await t.unused(foreign)).toBe(true);
    });

    it.each([
        ['removed', 'removed'],
        ['platform-suspended', 'suspended'],
    ] as const)('refuses a %s engine in any organization, saying why', async (statusReason, reason) => {
        const t = setup();
        const org = testOrgId();
        const engine = await createTestEngine();
        await t.register(await engine.register(await t.issue(org)));
        const stored = t.stores.state.engines.get(engine.engineId);
        if (stored === undefined) {
            throw new Error('engine not stored');
        }
        t.stores.state.engines.set(engine.engineId, { ...stored, status: 'suspended', statusReason });
        for (const code of [await t.issue(org), await t.issue(testOrgId())]) {
            expect(await t.register(await engine.register(code))).toEqual({ kind: 'engine-suspended', reason });
            expect(await t.unused(code)).toBe(true);
        }
    });

    it('refuses an engine the old code revoked as removed, and tombstones it', async () => {
        const t = setup();
        const org = testOrgId();
        const engine = await createTestEngine();
        await t.register(await engine.register(await t.issue(org)));
        const stored = t.stores.state.engines.get(engine.engineId);
        if (stored === undefined) {
            throw new Error('engine not stored');
        }
        t.stores.state.engines.set(engine.engineId, { ...stored, status: 'suspended', statusReason: 'owner-revoked' });
        const code = await t.issue(testOrgId());
        expect(await t.register(await engine.register(code))).toEqual({ kind: 'engine-suspended', reason: 'removed' });
        expect(t.stores.state.engines.get(engine.engineId)).toMatchObject({ statusReason: 'removed' });
        expect(t.stores.state.tombstones.has(engine.engineId)).toBe(true);
    });

    it('refuses a tombstoned ID whose engine row is gone, in every organization', async () => {
        const t = setup();
        const engine = await createTestEngine();
        t.stores.state.tombstones.set(engine.engineId, {
            publicKey: engine.publicKey,
            hostname: defaultHostname(engine.engineId, TEST_ENGINE_DOMAIN),
            removedAt: NOW,
        });
        const code = await t.issue(testOrgId());
        expect(await t.register(await engine.register(code))).toEqual({ kind: 'engine-suspended', reason: 'removed' });
        expect(await t.unused(code)).toBe(true);
        expect(t.stores.state.engines.has(engine.engineId)).toBe(false);
    });

    it('refuses a new engine without engines.create, and at engines.max, leaving the code unused', async () => {
        const t = setup();
        const org = testOrgId();
        const code = await t.issue(org);
        t.entitlements.grant(org, { enginesCreate: false });
        expect(await t.register(await (await createTestEngine()).register(code))).toEqual({ kind: 'not-entitled' });
        expect(await t.unused(code)).toBe(true);
        t.entitlements.grant(org, { enginesCreate: true, enginesMax: 1 });
        const first = await createTestEngine();
        expect((await t.register(await first.register(code))).kind).toBe('registered');
        const next = await t.issue(org).catch(() => null);
        expect(next).toBeNull();
        t.entitlements.grant(org, { enginesMax: 2 });
        const other = await t.issue(org);
        t.entitlements.grant(org, { enginesMax: 1 });
        expect(await t.register(await (await createTestEngine()).register(other))).toEqual({ kind: 'engine-limit' });
        expect(await t.unused(other)).toBe(true);
        // The existing engine re-links at its quota: re-registration creates nothing.
        expect((await t.register(await first.register(other))).kind).toBe('registered');
    });

    it('registers a new engine past engines.max on a plan that only warns (ADR 0025)', async () => {
        const t = setup();
        const org = testOrgId();
        t.entitlements.grant(org, { enginesMax: 1, overLimit: 'warn' });
        for (let engine = 0; engine < 2; engine++) {
            const code = await t.issue(org);
            expect((await t.register(await (await createTestEngine()).register(code))).kind).toBe('registered');
        }
    });

    it('retries once when a concurrent registration of the same key won, and answers as re-registration', async () => {
        let raced = false;
        const t = setup({
            wrapLinkCodes: (store, stores) => ({
                ...store,
                async redeemForNewEngine(codeHash, engine, maxActiveEngines) {
                    if (!raced) {
                        raced = true;
                        stores.state.engines.set(engine.engineId, engine);
                        return 'conflict';
                    }
                    return store.redeemForNewEngine(codeHash, engine, maxActiveEngines);
                },
            }),
        });
        const engine = await createTestEngine();
        const org = testOrgId();
        const code = await t.issue(org);
        expect(await t.register(await engine.register(code))).toEqual({
            kind: 'registered',
            response: await expectedResponse(engine),
            orgId: org,
            relinked: true,
        });
        expect(await t.unused(code)).toBe(false);
    });

    it('answers invalid-link-code when it loses the race twice', async () => {
        const t = setup({
            wrapLinkCodes: (store) => ({
                ...store,
                redeemForNewEngine: () => Promise.resolve('conflict'),
                redeemForExistingEngine: () => Promise.resolve('conflict'),
            }),
        });
        const code = await t.issue(testOrgId());
        expect(await t.register(await (await createTestEngine()).register(code))).toEqual({
            kind: 'invalid-link-code',
        });
        expect(await t.unused(code)).toBe(true);
    });

    it('sees a suspension that raced a re-registration', async () => {
        const t = setup({
            wrapLinkCodes: (store, stores) => ({
                ...store,
                redeemForExistingEngine(codeHash, refresh) {
                    const engine = stores.state.engines.get(refresh.engineId);
                    if (engine !== undefined) {
                        stores.state.engines.set(refresh.engineId, { ...engine, status: 'suspended' });
                    }
                    return store.redeemForExistingEngine(codeHash, refresh);
                },
            }),
        });
        const org = testOrgId();
        const engine = await createTestEngine();
        await t.register(await engine.register(await t.issue(org)));
        const code = await t.issue(org);
        expect(await t.register(await engine.register(code))).toEqual({
            kind: 'engine-suspended',
            reason: 'suspended',
        });
        expect(await t.unused(code)).toBe(true);
    });
});
