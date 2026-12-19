import { describe, expect, it } from 'vitest';
import { renderEmail } from './render-email';
import { STATUS_EMAIL_DELAY_MS } from '../../shared/notifications/kinds/project-status';
import { createTestEngine } from '../../testing/test-engine';
import { createNotificationScenario, NOTIFICATION_START_MS as START } from '../../testing/test-notifications';
import { RETRY_DELAY_MS } from '../../domain/notifications/deliver-notifications';

const signal = new AbortController().signal;
const due = START + STATUS_EMAIL_DELAY_MS;
async function setup(count = 2) {
    const t = await createNotificationScenario();
    t.directory.setPeople(t.orgId, [t.owner]);
    const targets = await Promise.all(
        Array.from({ length: count }, async (_, i) => {
            const { engineId } = await createTestEngine();
            t.directory.setProject(t.orgId, engineId, {
                label: 'Site ' + String(i),
                hostname: engineId + '.example.test',
            });
            return { orgId: t.orgId, engineId };
        }),
    );
    async function offline(offset = 0) {
        for (const [i, target] of targets.entries()) {
            t.clock.set(START + i * offset);
            await t.notifications.notify(
                'project-status',
                target,
                { kind: 'offline', lastSeenAt: t.clock.nowMs() },
                signal,
            );
        }
    }
    return { ...t, targets, offline };
}

describe('project status digests', () => {
    it('sends one outage and one recovery for 13 projects across a cron boundary', async () => {
        const t = await setup(13);
        await t.offline(500);
        expect((await t.deliver(due)).emails).toBe(0);
        expect((await t.deliver(due + 300000)).emails).toBe(1);
        expect(t.open().filter((row) => row.emailedAt !== null)).toHaveLength(13);
        t.clock.set(START + 90 * 60000);
        for (const target of t.targets)
            await t.notifications.notify('project-status', target, { kind: 'back-online' }, signal);
        expect((await t.deliver(t.clock.nowMs() + STATUS_EMAIL_DELAY_MS)).emails).toBe(1);
        const messages = t.emailsTo(t.owner);
        expect(messages.map((m) => m.items.length)).toEqual([13, 13]);
        for (const [i, message] of messages.entries()) {
            const rendered = renderEmail(message);
            expect(rendered.subject).toContain('13');
            expect(rendered.subject).toContain(i === 0 ? 'offline' : 'online');
            for (const [index, target] of t.targets.entries()) {
                expect(rendered.text).toContain('Site ' + String(index));
                expect(rendered.text).toContain('/engines/' + target.engineId);
            }
            expect(rendered.headers?.['List-Unsubscribe']).toBe('<' + message.unsubscribe.oneClick + '>');
        }
        expect(t.signed.map((c) => c.kinds)).toEqual([['project-status'], ['project-status']]);
    });
    it('drops a revoked project before counting, linking or rendering it', async () => {
        const t = await setup(3);
        await t.offline();
        const [first, second, secret] = t.targets;
        if (!first || !second || !secret) throw new Error('missing target');
        t.directory.setPeople(t.orgId, [
            {
                ...t.owner,
                orgRole: 'member',
                projects: { [first.engineId]: 'approved', [second.engineId]: 'approved' },
            },
        ]);
        await t.store.setOverride(t.orgId, t.owner.userId, 'project-status', 'email');
        await t.deliver(due);
        const [message] = t.emailsTo(t.owner);
        if (!message) throw new Error('missing email');
        expect(message.items).toHaveLength(2);
        expect(renderEmail(message).text).not.toContain('Site 2');
        expect(JSON.stringify(message)).not.toContain(secret.engineId);
    });
    it('retries the batch and omits a project that recovered before successful delivery', async () => {
        const t = await setup(3);
        await t.offline();
        expect(await t.deliver(due, { send: () => Promise.reject(new Error('down')) })).toEqual({
            emails: 0,
            failed: 1,
        });
        const [first] = t.targets;
        if (!first) throw new Error('missing target');
        t.clock.set(due + 100);
        await t.notifications.notify('project-status', first, { kind: 'back-online' }, signal);
        await t.deliver(due + RETRY_DELAY_MS);
        expect(t.emailsTo(t.owner).map((m) => m.items.length)).toEqual([2]);
    });

    it('looks beyond the first 200 rows without sharing a message between recipients', async () => {
        const t = await setup(201);
        t.directory.setPeople(t.orgId, [t.owner, t.admin]);
        await t.offline();
        await t.deliver(due);
        await t.deliver(due + 300000);
        for (const person of [t.owner, t.admin]) {
            expect(t.emailsTo(person).map((m) => m.items.length)).toEqual([201]);
        }
        const [english] = t.emailsTo(t.admin);
        if (!english) throw new Error('missing email');
        expect(renderEmail(english).subject).toBe('Projects offline (201) · Acme');
    });
    it('keeps events outside the fixed window separate even after a delayed cron', async () => {
        const t = await setup(2);
        await t.offline(121000);
        await t.deliver(due + 300000);
        expect(t.emailsTo(t.owner).map((m) => m.items.length)).toEqual([1, 1]);
    });
    it('omits a project that recovered while checking the audience', async () => {
        const t = await setup(3);
        await t.offline();
        const [target] = t.targets;
        if (!target) throw new Error('missing target');
        const original = t.directory.place.bind(t.directory);
        t.directory.place = async (...args) => {
            t.directory.place = original;
            await t.notifications.notify('project-status', target, { kind: 'back-online' }, signal);
            return original(...args);
        };
        await t.deliver(due);
        expect(t.emailsTo(t.owner).map((m) => m.items.length)).toEqual([2]);
    });
    it('reserves the same wave only once across overlapping cron runs', async () => {
        const t = await setup();
        await t.offline();
        await Promise.all([t.deliver(due), t.deliver(due)]);
        expect(t.emailsTo(t.owner)).toHaveLength(1);
    });
});
