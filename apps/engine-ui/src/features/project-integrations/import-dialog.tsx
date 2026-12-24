import { PROJECT_IMPORT_LIMIT } from '@ptbk/engine-api';
import type { ProjectIntegrationInput, ProjectIntegrations } from '@ptbk/engine-api';
import { Button, Dialog, Field, Input } from '@ptbk/ui';
import { useRef, useState } from 'react';

import { m } from '../../paraglide/messages';
import { HOST_LABELS } from './import-offer';
import { useProjectAction } from './use-project-action';
import { Destination } from './source-details';
import { SourceEditor } from './source-editor';

type Host = ProjectIntegrations['imports'][number];

export function ImportDialog({
    existing,
    detected,
    onClose,
}: {
    readonly existing: readonly string[];
    readonly detected: readonly Host[];
    readonly onClose: () => void;
}) {
    const action = useProjectAction();
    const [candidates, setCandidates] = useState<ProjectIntegrationInput[]>();
    const [review, setReview] = useState<ProjectIntegrationInput>();
    const [reading, setReading] = useState(false);
    const [failed, setFailed] = useState(false);
    const file = useRef<HTMLInputElement>(null);
    const busy = reading || action.pending;
    function preview(source: Host | 'toml' | 'json', content?: string) {
        setCandidates(undefined);
        setFailed(false);
        action.run({ op: 'preview', source, content }, (result) => {
            setCandidates(result.candidates ?? []);
        });
    }
    async function read() {
        const input = file.current;
        const chosen = input?.files?.[0];
        if (input) input.value = '';
        if (!chosen || chosen.size > PROJECT_IMPORT_LIMIT || !/\.(toml|json)$/i.test(chosen.name)) {
            setFailed(true);
            return;
        }
        setReading(true);
        try {
            const content = await chosen.text();
            preview(/\.toml$/i.test(chosen.name) ? 'toml' : 'json', content);
        } catch {
            setFailed(true);
        } finally {
            setReading(false);
        }
    }
    if (review)
        return (
            <SourceEditor
                target={{ initial: review, editing: false }}
                existing={existing}
                onClose={() => {
                    setReview(undefined);
                }}
            />
        );
    return (
        <Dialog open title={m.sources_import_title()} onClose={onClose} description={m.sources_import_detail()}>
            <div className="flex flex-col gap-5">
                <section>
                    <h3 className="mb-2 text-sm font-medium">{m.sources_import_host()}</h3>
                    <div className="flex flex-wrap gap-2">
                        {(detected.length ? detected : (['claude', 'cursor', 'codex'] as const)).map((host) => (
                            <Button
                                key={host}
                                size="sm"
                                disabled={busy}
                                onClick={() => {
                                    preview(host);
                                }}
                            >
                                {HOST_LABELS[host]}
                            </Button>
                        ))}
                    </div>
                </section>
                <div className="flex flex-wrap items-end gap-2">
                    <Field
                        className="min-w-0 flex-1"
                        label={m.sources_import_file()}
                        error={failed ? m.sources_import_failed() : undefined}
                    >
                        {(control) => (
                            <Input
                                {...control}
                                ref={file}
                                type="file"
                                accept=".json,.toml"
                                disabled={busy}
                                onChange={() => {
                                    setFailed(false);
                                    setCandidates(undefined);
                                }}
                            />
                        )}
                    </Field>
                    <Button
                        loading={busy}
                        onClick={() => {
                            void read();
                        }}
                    >
                        {m.sources_import_preview()}
                    </Button>
                </div>
                {candidates?.length ? (
                    <section>
                        <h3 className="text-sm font-medium">{m.sources_import_candidates()}</h3>
                        <ul className="divide-y divide-border">
                            {candidates.map((item) => (
                                <li key={item.name} className="flex flex-wrap items-center justify-between gap-2 py-3">
                                    <div className="min-w-0 [overflow-wrap:anywhere]">
                                        <strong>{item.name}</strong>
                                        <Destination item={item} />
                                    </div>
                                    {existing.includes(item.name) ? (
                                        <span className="text-sm text-text-muted">{m.sources_import_existing()}</span>
                                    ) : (
                                        <Button
                                            size="sm"
                                            onClick={() => {
                                                setReview(item);
                                            }}
                                        >
                                            {m.sources_review()}
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </section>
                ) : candidates ? (
                    <p role="status">{m.sources_import_none()}</p>
                ) : null}
            </div>
        </Dialog>
    );
}
