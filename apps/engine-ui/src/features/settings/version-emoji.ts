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
    return VERSION_EMOJI[versionHash(version) % VERSION_EMOJI.length] ?? '';
}

/** FNV-1a over the version string: the one hash both a version's emoji and its tune come from. */
export function versionHash(text: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    return hash;
}
