import { describe, expect, it } from 'vitest';

import { createMemorySessionStorage } from '../../testing/memory-storage';
import { createFeedbackInbox, FEEDBACK_KEY } from './feedback-inbox';

const FRAGMENT = '#r=eyJ2IjoxfQ';
const OTHER_KEY = 'A'.repeat(22);

describe('the feedback inbox', () => {
    it('holds a fragment in memory under a fresh one-time key, and nothing in storage', () => {
        const storage = createMemorySessionStorage();
        const inbox = createFeedbackInbox(storage);
        const key = inbox.receive(FRAGMENT);
        expect(key).toMatch(FEEDBACK_KEY);
        expect(inbox.peek(key)).toBe(FRAGMENT);
        expect(inbox.peek(OTHER_KEY)).toBeNull();
        expect(storage.entries.size).toBe(0);
    });

    it('keeps a fragment across a reload only once persisted for sign-in', () => {
        const storage = createMemorySessionStorage();
        const key = createFeedbackInbox(storage).receive(FRAGMENT);
        expect(createFeedbackInbox(storage).peek(key)).toBeNull();

        const first = createFeedbackInbox(storage);
        const persistedKey = first.receive(FRAGMENT);
        expect(first.persist(persistedKey)).toBe(true);
        const afterReload = createFeedbackInbox(storage);
        expect(afterReload.peek(persistedKey)).toBe(FRAGMENT);
        expect(afterReload.peek(persistedKey)).toBe(FRAGMENT);
        expect(afterReload.peek(key)).toBeNull();
    });

    it('keeps nothing oversized, and persists no unknown key and nothing without storage', () => {
        const storage = createMemorySessionStorage();
        const inbox = createFeedbackInbox(storage);
        const oversized = inbox.receive(`#r=${'A'.repeat(1_000_001)}`);
        expect(inbox.peek(oversized)).toBe('');
        expect(inbox.persist(oversized)).toBe(false);
        expect(inbox.persist(OTHER_KEY)).toBe(false);
        const noStorage = createFeedbackInbox(undefined);
        expect(noStorage.persist(noStorage.receive(FRAGMENT))).toBe(false);
        expect(noStorage.peek(OTHER_KEY)).toBeNull();
        expect(storage.entries.size).toBe(0);
    });

    it('survives storage that throws', () => {
        const throwing = {
            getItem: () => {
                throw new Error('denied');
            },
            setItem: () => {
                throw new Error('quota');
            },
            removeItem: () => {
                throw new Error('denied');
            },
        };
        const inbox = createFeedbackInbox(throwing);
        const key = inbox.receive(FRAGMENT);
        expect(inbox.persist(key)).toBe(false);
        inbox.forget(key);
        expect(inbox.peek(key)).toBeNull();
    });

    it.each([
        ['not JSON', 'not json'],
        ['null', 'null'],
        ['a string', '"text"'],
        ['another key', JSON.stringify({ key: 'B'.repeat(22), fragment: FRAGMENT })],
        ['no fragment', JSON.stringify({ key: OTHER_KEY })],
        ['a fragment that is no string', JSON.stringify({ key: OTHER_KEY, fragment: 1 })],
        ['an oversized fragment', JSON.stringify({ key: OTHER_KEY, fragment: 'A'.repeat(1_000_004) })],
    ])('finds nothing in storage holding %s', (_, value) => {
        expect(createFeedbackInbox(createMemorySessionStorage({ 'ptbk.feedback': value })).peek(OTHER_KEY)).toBeNull();
    });

    it('forgets on Send or Discard, in memory and storage, and a new link replaces an older one', () => {
        const storage = createMemorySessionStorage();
        const inbox = createFeedbackInbox(storage);
        const key = inbox.receive(FRAGMENT);
        inbox.persist(key);
        inbox.forget(key);
        expect(inbox.peek(key)).toBeNull();
        expect(storage.entries.size).toBe(0);

        const older = inbox.receive(FRAGMENT);
        inbox.persist(older);
        const newer = inbox.receive(FRAGMENT);
        expect(inbox.peek(older)).toBeNull();
        expect(storage.entries.size).toBe(0);
        expect(inbox.peek(newer)).toBe(FRAGMENT);
    });
});
