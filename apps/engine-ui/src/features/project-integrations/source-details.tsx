import type { ProjectIntegration, ProjectIntegrationInput } from '@ptbk/engine-api';
import { CopyButton, StatusPill } from '@ptbk/ui';

import { m } from '../../paraglide/messages';

export function transportLabel(kind: ProjectIntegrationInput['kind']) {
    switch (kind) {
        case 'http':
            return m.sources_http();
        case 'sse':
            return m.sources_sse();
        case 'stdio':
            return m.sources_stdio();
        case 'skill':
            return m.sources_skill_source();
    }
}

export function SourceStatus({ status }: { readonly status: string }) {
    switch (status) {
        case 'ready':
            return <StatusPill tone="success">{m.sources_ready()}</StatusPill>;
        case 'disabled':
            return <StatusPill tone="neutral">{m.ai_tools_status_disabled()}</StatusPill>;
        case 'needs-approval':
            return <StatusPill tone="warning">{m.sources_needs_approval()}</StatusPill>;
        case 'needs-credential':
            return <StatusPill tone="warning">{m.sources_needs_credential()}</StatusPill>;
        case 'error':
            return <StatusPill tone="danger">{m.ai_tools_status_error()}</StatusPill>;
        default:
            return <StatusPill tone="neutral">{m.sources_unchecked()}</StatusPill>;
    }
}

/** Quote the exact argument vector. Adjacent words, empty arguments and a single value with spaces differ. */
export function Destination({ item }: { readonly item: ProjectIntegrationInput }) {
    return (
        <div className="flex flex-col gap-1 text-sm [overflow-wrap:anywhere]">
            <span className="text-xs text-text-muted">{transportLabel(item.kind)}</span>
            <code dir="ltr" className="whitespace-pre-wrap">
                {item.kind === 'stdio' ? JSON.stringify([item.command, ...(item.args ?? [])]) : item.url}
            </code>
            {item.credential ? (
                <span>
                    {m.integration_secret_names_label()} <code>{item.credential}</code>
                </span>
            ) : null}
            {item.envKey ? (
                <span>
                    {m.sources_env()} <code>{item.envKey}</code>
                </span>
            ) : null}
        </div>
    );
}

function Reference({ name, value }: { readonly name: string; readonly value: string }) {
    return (
        <span className="flex min-w-0 items-center gap-1 text-xs text-text-muted">
            <code className="[overflow-wrap:anywhere]">{value}</code>
            <CopyButton size="sm" label={m.sources_book_copy({ name })} value={value} />
        </span>
    );
}

export function BookReferences({ item }: { readonly item: ProjectIntegration }) {
    return (
        <>
            <Reference name={item.name} value={(item.kind === 'skill' ? 'SKILL @' : 'USE MCP @') + item.name} />
            {item.kind !== 'skill'
                ? item.skills
                      .filter((name) => /^[^{}\r\n]+$/.test(name))
                      .map((name) => (
                          <Reference key={name} name={name} value={'SKILL MCP @' + item.name + ' {' + name + '}'} />
                      ))
                : null}
        </>
    );
}

export function Discoveries({ item }: { readonly item: ProjectIntegration }) {
    return (
        <div className="text-sm text-text-muted [overflow-wrap:anywhere]">
            {item.tools.length ? (
                <p>
                    <strong>{m.sources_tools()}</strong> {item.tools.join(', ')}
                </p>
            ) : null}
            {item.skills.length ? (
                <p>
                    <strong>{m.sources_skills()}</strong> {item.skills.join(', ')}
                </p>
            ) : null}
        </div>
    );
}
