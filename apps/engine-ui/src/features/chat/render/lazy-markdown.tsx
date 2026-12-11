import { lazy, Suspense } from 'react';
import type { ReactNode } from 'react';

import { useBrowser } from '../../../app/browser-context';
import { PlainText } from './plain-text';
import { loadedMarkdown, preloadMarkdown } from './preload-markdown';

const LazyMarkdown = lazy(() => preloadMarkdown().then((module) => ({ default: module.Markdown })));

/** A finished agent reply as safe markdown; until the renderer has loaded, the same text plain. */
export function MessageMarkdown({
    source,
    renderText,
}: {
    readonly source: string;
    readonly renderText?: ((text: string) => ReactNode) | undefined;
}) {
    const { location } = useBrowser();
    const Markdown = loadedMarkdown()?.Markdown;
    if (Markdown !== undefined) return <Markdown source={source} origin={location.origin} renderText={renderText} />;
    return (
        <Suspense fallback={<PlainText text={source} />}>
            <LazyMarkdown source={source} origin={location.origin} renderText={renderText} />
        </Suspense>
    );
}
