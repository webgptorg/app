import type { Markdown } from './markdown';

export interface MarkdownModule {
    readonly Markdown: typeof Markdown;
}

let markdownModule: Promise<MarkdownModule> | undefined;
let loadedModule: MarkdownModule | undefined;

/**
 * Starts loading the markdown renderer, e.g. when a chat route loads, so finished replies render without a swap. A
 * module of its own: route loaders sit in the entry chunk, and must not pull the thread's renderers in with them.
 */
export function preloadMarkdown(): Promise<MarkdownModule> {
    markdownModule ??= import('./markdown').then((module) => {
        loadedModule = module;
        return module;
    });
    return markdownModule;
}

/**
 * The renderer once it has loaded. `lazy()` suspends on its first render even then, so a thread drew its replies plain
 * and swapped them for markdown a frame or more later.
 */
export function loadedMarkdown(): MarkdownModule | undefined {
    return loadedModule;
}
