import { describe, expect, it, vi } from 'vitest';

import type { TuneAudio } from './version-tune';
import { greetAfterUpdate, playTune, sharedAudio, versionTune } from './version-tune';

interface FakeAudio extends TuneAudio {
    readonly started: { hz: number; at: number }[];
    readonly resumed: () => number;
}

function fakeAudio(state: AudioContextState = 'running'): FakeAudio {
    const started: { hz: number; at: number }[] = [];
    let resumes = 0;
    const param = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
    const audio = {
        currentTime: 1,
        destination: {},
        state,
        started,
        resumed: () => resumes,
        resume: () => {
            resumes += 1;
            return Promise.resolve();
        },
        createGain: () => ({ gain: param(), connect: vi.fn() }),
        createOscillator: () => {
            const oscillator = {
                type: 'sine',
                frequency: param(),
                connect: vi.fn(),
                start: (at: number) => {
                    started.push({ hz: oscillator.frequency.value, at });
                },
                stop: vi.fn(),
            };
            return oscillator;
        },
    };
    return audio as unknown as FakeAudio;
}

describe('versionTune', () => {
    it('is five notes of the scale, the same for the same version', () => {
        const tune = versionTune('0.2.12-staging.28');
        expect(tune).toHaveLength(5);
        expect(versionTune('0.2.12-staging.28')).toEqual(tune);
        for (const hz of tune) expect(hz).toBeGreaterThanOrEqual(523.25);
    });

    it('sounds different for different versions', () => {
        const tunes = new Set<string>();
        for (let run = 1; run <= 50; run += 1) tunes.add(versionTune(`0.120.0-${String(run)}`).join());
        expect(tunes.size).toBeGreaterThan(40);
    });
});

describe('playTune', () => {
    it("plays the app's phrase, then the engine's, one after the other", async () => {
        const audio = fakeAudio();
        await playTune(audio, ['0.2.12-staging.28', '0.120.0-21']);
        expect(audio.started.map((note) => note.hz)).toEqual([
            ...versionTune('0.2.12-staging.28'),
            ...versionTune('0.120.0-21'),
        ]);
        const times = audio.started.map((note) => note.at);
        expect(times).toEqual([...times].sort((a, b) => a - b));
        expect(audio.resumed()).toBe(0);
    });

    it('resumes a suspended context first', async () => {
        const audio = fakeAudio('suspended');
        await playTune(audio, ['1.0.0']);
        expect(audio.resumed()).toBe(1);
        expect(audio.started).toHaveLength(5);
    });
});

describe('sharedAudio', () => {
    it('creates one context for the page', () => {
        const create = vi.fn(() => fakeAudio());
        const first = sharedAudio(create);
        expect(sharedAudio(create)).toBe(first);
        expect(create).toHaveBeenCalledTimes(1);
    });
});

describe('greetAfterUpdate', () => {
    it('waits for the first gesture, then plays the new version once', async () => {
        const target = new EventTarget();
        const audio = fakeAudio();
        greetAfterUpdate(target, '0.2.12-staging.28', () => audio);
        expect(audio.started).toHaveLength(0);
        target.dispatchEvent(new Event('keydown'));
        target.dispatchEvent(new Event('pointerdown'));
        await vi.waitFor(() => {
            expect(audio.started).toHaveLength(5);
        });
        expect(audio.started.map((note) => note.hz)).toEqual(versionTune('0.2.12-staging.28'));
    });

    it('swallows a context that cannot start', () => {
        const target = new EventTarget();
        const audio = { ...fakeAudio('suspended'), resume: () => Promise.reject(new Error('blocked')) };
        greetAfterUpdate(target, '1.0.0', () => audio);
        expect(() => target.dispatchEvent(new Event('pointerdown'))).not.toThrow();
    });
});
