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
 * The emoji for a version. Staging and dry-run versions end in their run number, so consecutive releases get
 * different emoji; any other version falls back to a hash of the whole string.
 */
export function versionEmoji(version: string): string {
    const run = /\.(\d+)$/u.exec(version)?.[1];
    const index = run === undefined ? fnv1a(version) : Number(run);
    return VERSION_EMOJI[index % VERSION_EMOJI.length] ?? '';
}

function fnv1a(text: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    return hash;
}
