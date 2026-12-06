import { m } from '../paraglide/messages';

/** Details from a provider or engine that the application cannot reliably translate. */
export function OriginalDiagnostic({ text }: { readonly text: string }) {
    return (
        <details className="text-xs text-text-muted">
            <summary className="cursor-pointer">{m.ui_technical_details()}</summary>
            <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
        </details>
    );
}
