import { describe, expect, it } from 'vitest';

import { VERSION_EMOJI, versionEmoji } from './version-emoji';

describe('versionEmoji', () => {
    it('lists each emoji once', () => {
        expect(new Set(VERSION_EMOJI).size).toBe(VERSION_EMOJI.length);
    });

    it('gives consecutive staging releases different emoji', () => {
        const seen = new Set<string>();
        for (let run = 100; run < 100 + VERSION_EMOJI.length; run += 1) {
            seen.add(versionEmoji(`0.2.12-staging.${String(run)}`));
        }
        expect(seen.size).toBe(VERSION_EMOJI.length);
    });

    it('picks by the run number, wrapping around the list', () => {
        expect(versionEmoji('0.2.12-staging.0')).toBe(VERSION_EMOJI[0]);
        expect(versionEmoji(`0.0.0-dryrun.${String(VERSION_EMOJI.length + 1)}`)).toBe(VERSION_EMOJI[1]);
    });

    it('is stable for a version without a run number', () => {
        const emoji = versionEmoji('1.0.0-beta');
        expect(VERSION_EMOJI).toContain(emoji);
        expect(versionEmoji('1.0.0-beta')).toBe(emoji);
        expect(versionEmoji('0.2.12')).not.toBe('');
    });
});
