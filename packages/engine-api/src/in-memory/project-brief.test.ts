import { describe, expect, it } from 'vitest';

import { KNOWN_CAPABILITIES } from '../capabilities/capability';
import { createEngineApiClient } from '../client';
import type { EngineApiResponse } from '../client';
import { AgentId } from '../common';
import { DEFAULT_CAPABILITIES, actorFromOptions, createInMemoryEngineCore } from '../in-memory-client';
import { OWNER_PERMISSIONS } from '../permissions';
import type { Permission } from '../permissions';
import { withClientReading } from '../reader';

const FIRST = { text: '**Project ready**\n\n- Next: {Review budget}', at: '2026-12-10T17:28:00+01:00' };
const SECOND = { text: 'New brief', at: '2026-12-10T16:29:00Z' };
const CHATTER = AgentId.parse('builtin-chatter');
const signal = () => AbortSignal.timeout(5_000);

function unwrap<T>(result: EngineApiResponse<T>): T {
    if (result.kind === 'problem') throw new Error(`Expected success, got ${result.problem.code}`);
    return result.data;
}

function setup(advertised = true) {
    const core = createInMemoryEngineCore({
        seed: { agents: [{ id: CHATTER, source: 'Chatter\nPERSONA The project spokesperson.', origin: 'core' }] },
        capabilities: DEFAULT_CAPABILITIES.filter(
            (capability) => advertised || capability !== KNOWN_CAPABILITIES.projectBrief,
        ),
    });
    const as = (permissions: readonly Permission[] = OWNER_PERMISSIONS) =>
        createEngineApiClient(withClientReading(core.transport(actorFromOptions({ member: { permissions } }))));
    return {
        owner: as(),
        without: (permission: Permission) => as(OWNER_PERMISSIONS.filter((value) => value !== permission)),
        controller: core.controller,
    };
}

describe('project-brief@1 in the in-memory engine', () => {
    it('serves the last saved brief while a shared refresh is pending', async () => {
        const { owner, controller } = setup();
        expect(unwrap(await owner.projectBrief.get(signal()))).toEqual({ brief: null, generating: false });
        controller.setProjectBrief({ brief: FIRST, generating: false });
        expect(unwrap(await owner.projectBrief.refresh(signal()))).toEqual({ accepted: true });
        expect(unwrap(await owner.projectBrief.refresh(signal()))).toEqual({ accepted: true });
        expect(unwrap(await owner.projectBrief.get(signal()))).toEqual({ brief: FIRST, generating: true });
        controller.setProjectBrief({ brief: SECOND, generating: false });
        expect(unwrap(await owner.projectBrief.get(signal()))).toEqual({ brief: SECOND, generating: false });
    });

    it('starts an ordinary Chatter discussion seeded with the exact displayed version and not the newer brief', async () => {
        const { owner, controller } = setup();
        controller.setProjectBrief({ brief: FIRST, generating: false });
        controller.setProjectBrief({ brief: SECOND, generating: false });
        const { chatId } = unwrap(await owner.projectBrief.discuss({ at: FIRST.at }, signal()));
        const chat = unwrap(await owner.chats.get(chatId, signal()));
        expect(chat.members.map(({ key }) => key)).toEqual(['user', CHATTER]);
        const entries = unwrap(await owner.chats.listEntries(chatId, {}, signal()));
        const messages = entries.items.filter(({ type }) => type === 'message');
        expect(messages).toEqual([
            expect.objectContaining({
                author: { kind: 'agent', key: CHATTER },
                content: FIRST.text,
                createdAt: new Date(FIRST.at).toISOString(),
                status: 'completed',
            }),
        ]);
        expect(await owner.projectBrief.discuss({ at: new Date(FIRST.at).toISOString() }, signal())).toMatchObject({
            kind: 'problem',
            problem: { code: 'not-found' },
        });
    });

    it('requires the capability, brief permission, and read and write permissions for the discussion', async () => {
        const { owner: unadvertised } = setup(false);
        expect(await unadvertised.projectBrief.get(signal())).toMatchObject({
            kind: 'problem',
            problem: { code: 'capability-not-supported' },
        });

        const { without } = setup();
        const reader = without('settings.manage');
        for (const result of [
            await reader.projectBrief.get(signal()),
            await reader.projectBrief.refresh(signal()),
            await reader.projectBrief.discuss({ at: FIRST.at }, signal()),
        ]) {
            expect(result).toMatchObject({
                kind: 'problem',
                problem: { code: 'forbidden', requiredPermission: 'settings.manage' },
            });
        }
        for (const permission of ['chats.read', 'chats.write'] as const) {
            expect(await without(permission).projectBrief.discuss({ at: FIRST.at }, signal())).toMatchObject({
                kind: 'problem',
                problem: { code: 'forbidden', requiredPermission: permission },
            });
        }
    });

    it('hides attachments and their activity when they belong to the owner-only discussion', async () => {
        const { owner, without, controller } = setup();
        const reader = without('settings.manage');
        controller.setProjectBrief({ brief: FIRST, generating: false });
        const { chatId } = unwrap(await owner.projectBrief.discuss({ at: FIRST.at }, signal()));
        const sharedChat = unwrap(await owner.chats.create({}, signal()));
        const upload = async (name: string) =>
            unwrap(await owner.files.upload({ name, purpose: 'attachment', file: new Blob([name]) }, signal()));
        const privateFile = await upload('owner-review.txt');
        const sharedFile = await upload('team-review.txt');
        const events = unwrap(await reader.events.stream({}, signal()));
        const iterator = events[Symbol.asyncIterator]();

        try {
            unwrap(await owner.chats.sendMessage(chatId, { content: '', fileIds: [privateFile.id] }, signal()));
            expect(unwrap(await owner.files.get(privateFile.id, signal())).chatId).toBe(chatId);
            expect(unwrap(await owner.files.stats({}, signal())).byPurpose.attachment).toBe(2);

            for (const result of [
                await reader.files.get(privateFile.id, signal()),
                await reader.files.listVersions(privateFile.id, {}, signal()),
                await reader.files.download(privateFile.id, {}, signal()),
                await reader.files.delete(privateFile.id, signal()),
            ]) {
                expect(result).toMatchObject({ kind: 'problem', problem: { code: 'not-found' } });
            }
            expect(unwrap(await reader.files.list({}, signal())).items.map(({ id }) => id)).toEqual([sharedFile.id]);
            expect(unwrap(await reader.files.stats({}, signal())).byPurpose.attachment).toBe(1);

            unwrap(await owner.files.delete(privateFile.id, signal()));
            unwrap(await owner.chats.sendMessage(sharedChat.id, { content: '', fileIds: [sharedFile.id] }, signal()));
            for (;;) {
                const next = await iterator.next();
                if (next.done === true) throw new Error('No file update');
                const { event } = next.value;
                if (event.type === 'file.changed') {
                    expect(event.fileId).toBe(sharedFile.id);
                    break;
                }
                if (event.type === 'activity' && 'fileId' in event.activity) {
                    expect(event.activity.fileId).not.toBe(privateFile.id);
                }
            }

            const activity = unwrap(await reader.activity.list({ kind: 'file.' }, signal()));
            expect(
                activity.items.flatMap((item) =>
                    item.kind === 'known' && 'fileId' in item.activity ? [item.activity.fileId] : [],
                ),
            ).toEqual([sharedFile.id]);
            expect(unwrap(await reader.files.get(sharedFile.id, signal())).chatId).toBe(sharedChat.id);
        } finally {
            await iterator.return?.();
        }
    });

    it('hides the owner-only discussion from ordinary chat reads, writes, lists and events', async () => {
        const { owner, without, controller } = setup();
        const reader = without('settings.manage');
        controller.setProjectBrief({ brief: FIRST, generating: false });
        const events = unwrap(await reader.events.stream({}, signal()));
        const { chatId } = unwrap(await owner.projectBrief.discuss({ at: FIRST.at }, signal()));
        const shared = unwrap(await owner.chats.create({}, signal()));
        const iterator = events[Symbol.asyncIterator]();
        try {
            expect(await iterator.next()).toMatchObject({
                done: false,
                value: { event: { type: 'chat.changed', chatId: shared.id } },
            });
        } finally {
            await iterator.return?.();
        }
        expect(unwrap(await reader.chats.listAll({}, signal())).items.map(({ id }) => id)).toEqual([shared.id]);
        expect(unwrap(await reader.chats.list(CHATTER, {}, signal())).items.map(({ id }) => id)).toEqual([shared.id]);
        for (const result of [
            await reader.chats.get(chatId, signal()),
            await reader.chats.listEntries(chatId, {}, signal()),
            await reader.chats.sendMessage(chatId, { content: 'Please repeat the brief' }, signal()),
        ]) {
            expect(result).toMatchObject({ kind: 'problem', problem: { code: 'not-found' } });
        }
    });
});
