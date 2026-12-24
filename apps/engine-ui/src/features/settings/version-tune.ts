import { versionHash } from './version-hash';

/**
 * The tune's lowest note, C5. Each note is a step of a pentatonic scale (steps of 12/5 semitones, rounded: C D F G B♭
 * and on into the next octave), so any pick of them sounds like a tune, never like an error.
 */
const BASE_HZ = 523.25;
const NOTES_PER_PHRASE = 5;
const NOTE_SECONDS = 0.16;
const PHRASE_GAP_SECONDS = 0.14;
const PEAK_GAIN = 0.2;
/** An exponential ramp cannot start or end at zero. */
const SILENT_GAIN = 0.0001;

/** The part of an `AudioContext` the player uses, so tests can hand it a fake. */
export type TuneAudio = Pick<
    AudioContext,
    'currentTime' | 'destination' | 'state' | 'resume' | 'createOscillator' | 'createGain'
>;

/**
 * A version's tune: five notes taken three bits at a time from the same hash its emoji comes from, so a version
 * always sounds the same and another version almost always different.
 */
export function versionTune(version: string): readonly number[] {
    const hash = versionHash(version);
    return Array.from({ length: NOTES_PER_PHRASE }, (_, index) => {
        const step = (hash >>> (index * 3)) & 7;
        return BASE_HZ * 2 ** (Math.round((step * 12) / 5) / 12);
    });
}

/** Plays each version's tune in turn with a short pause between them: the app's, then the engine's. */
export async function playTune(audio: TuneAudio, versions: readonly string[]): Promise<void> {
    if (audio.state !== 'running') await audio.resume();
    let at = audio.currentTime + 0.02;
    for (const version of versions) {
        for (const hz of versionTune(version)) {
            const oscillator = audio.createOscillator();
            const gain = audio.createGain();
            oscillator.type = 'triangle';
            oscillator.frequency.value = hz;
            gain.gain.setValueAtTime(SILENT_GAIN, at);
            gain.gain.exponentialRampToValueAtTime(PEAK_GAIN, at + 0.02);
            gain.gain.exponentialRampToValueAtTime(SILENT_GAIN, at + NOTE_SECONDS);
            oscillator.connect(gain);
            gain.connect(audio.destination);
            oscillator.start(at);
            oscillator.stop(at + NOTE_SECONDS);
            at += NOTE_SECONDS;
        }
        at += PHRASE_GAP_SECONDS;
    }
}

let shared: TuneAudio | undefined;

/** One context for the page: browsers cap how many a page may open. Created on first use, inside a gesture. */
export function sharedAudio(create: () => TuneAudio = () => new AudioContext()): TuneAudio {
    shared ??= create();
    return shared;
}

const GESTURES = ['pointerdown', 'keydown'] as const;

/**
 * Plays the new version's tune after an update. Browsers start no sound before the person interacts with the page,
 * and the reload that brought the update does not count, so it waits for the first click or key press.
 */
export function greetAfterUpdate(
    target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
    version: string,
    audio: () => TuneAudio = sharedAudio,
): void {
    const play = () => {
        for (const gesture of GESTURES) target.removeEventListener(gesture, play, true);
        void playTune(audio(), [version]).catch(() => undefined);
    };
    for (const gesture of GESTURES) target.addEventListener(gesture, play, true);
}
