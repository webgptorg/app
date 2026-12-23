import { describe, expect, it } from 'vitest';

import { VERSION_EMOJI, versionEmoji } from './version-emoji';

describe('versionEmoji', () => {
    it('lists each emoji once', () => {
        expect(new Set(VERSION_EMOJI).size).toBe(VERSION_EMOJI.length);
    });

    it('derives the same emoji from the same version, for app and engine alike', () => {
        for (const version of ['0.2.12-staging.26', '0.120.0-21', '1.0.0', '0.0.0-dryrun.100000022']) {
            expect(VERSION_EMOJI).toContain(versionEmoji(version));
            expect(versionEmoji(version)).toBe(versionEmoji(version));
        }
    });

    it('pins the hash, so a release keeps its emoji across builds', () => {
        expect(versionEmoji('')).toBe(VERSION_EMOJI[0x811c9dc5 % VERSION_EMOJI.length]);
    });

    it('spreads versions over the list', () => {
        const seen = new Set<string>();
        for (let run = 1; run <= 200; run += 1) {
            seen.add(versionEmoji(`0.120.0-${String(run)}`));
        }
        expect(seen.size).toBeGreaterThan(VERSION_EMOJI.length / 2);
    });
});
