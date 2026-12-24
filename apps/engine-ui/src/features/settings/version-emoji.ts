import { versionHash } from './version-hash';

/**
 * One emoji per app version, so a person can tell at a glance in Settings that the app updated. Single code points
 * only: no skin tones or joiners, which render differently or as several glyphs on older systems.
 */
export const VERSION_EMOJI: readonly string[] = [
    '🦊',
    '🐙',
    '🦉',
    '🐢',
    '🦋',
    '🐝',
    '🦄',
    '🐳',
    '🦀',
    '🐌',
    '🦒',
    '🦓',
    '🦔',
    '🦕',
    '🦖',
    '🐧',
    '🐸',
    '🐨',
    '🐼',
    '🦁',
    '🐯',
    '🐮',
    '🐷',
    '🐵',
    '🦩',
    '🦚',
    '🦜',
    '🦦',
    '🦥',
    '🦘',
    '🦡',
    '🐿',
    '🌵',
    '🌻',
    '🌷',
    '🍀',
    '🍁',
    '🍄',
    '🌴',
    '🌲',
    '🍎',
    '🍋',
    '🍉',
    '🍇',
    '🍓',
    '🍒',
    '🍍',
    '🥝',
    '🥑',
    '🌶',
    '🥕',
    '🌽',
    '🥨',
    '🧀',
    '🍩',
    '🍪',
    '🚀',
    '⛵',
    '🎈',
    '🎲',
    '🎸',
    '🔔',
    '💎',
    '🧭',
];

/**
 * The emoji for a version, a pseudo-hash (FNV-1a) of the version string, so any release of the app or the engine,
 * stable or pre-release, has its own without a list to keep. Shown as a pair, app and engine, the two identify the
 * combination a person runs.
 */
export function versionEmoji(version: string): string {
    const index = versionHash(version) % VERSION_EMOJI.length;
    return VERSION_EMOJI.slice(index, index + 1).join('');
}
