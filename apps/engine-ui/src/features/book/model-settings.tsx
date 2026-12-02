import { Button, Dialog, Field, Input, Select } from '@ptbk/ui';
import { useId, useState } from 'react';

import { m } from '../../paraglide/messages';
import { agentBookModel, type ModelRow } from './language/agent-book';
import { useEngineBookLanguage } from './language/use-engine-book-language';

const harnessNames = new Map([
    ['OPENAI_CODEX', 'OpenAI Codex'],
    ['CLAUDE_CODE', 'Claude Code'],
    ['GITHUB_COPILOT', 'GitHub Copilot'],
    ['OPENCODE', 'OpenCode'],
    ['GEMINI', 'Gemini'],
    ['QWEN_CODE', 'Qwen Code'],
]);
const LEGACY_THINKING_LEVELS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const LEGACY_HARNESSES = [...harnessNames.keys()];

// Examples for the supported harnesses. The engine validates the entered ID.
const suggestedModels = new Map([
    ['OPENAI_CODEX', 'gpt-5-codex'],
    ['CLAUDE_CODE', 'sonnet'],
    ['GITHUB_COPILOT', 'claude-sonnet-5.5'],
    ['OPENCODE', 'anthropic/claude-sonnet-4-5'],
    ['GEMINI', 'gemini-2.5-pro'],
    ['QWEN_CODE', 'qwen3-coder-plus'],
]);

function rowLabel(row: ModelRow): string {
    const parts = [
        row.harness && (harnessNames.get(row.harness) ?? row.harness),
        row.model,
        row.thinking,
        row.provider,
        row.origin,
        row.runtime,
    ];
    return parts.filter(Boolean).join(' · ') || m.model_any();
}

function RowDialog({
    row,
    harnesses,
    thinkingLevels,
    onApply,
    onClose,
}: {
    row: ModelRow;
    harnesses: readonly string[];
    thinkingLevels: readonly string[];
    onApply: (next: ModelRow) => void;
    onClose: () => void;
}) {
    const [harness, setHarness] = useState(row.harness ?? '');
    const [model, setModel] = useState(row.model ?? '');
    const [thinking, setThinking] = useState(row.thinking ?? '');
    const [invalid, setInvalid] = useState(false);
    const modelList = useId();
    const suggestion = suggestedModels.get(harness);
    const suggestions = harness === '' ? [...suggestedModels.values()] : suggestion === undefined ? [] : [suggestion];
    return (
        <Dialog
            open
            onClose={onClose}
            title={m.model_combination()}
            footer={
                <>
                    <Button onClick={onClose}>{m.ui_cancel()}</Button>
                    <Button type="submit" form="agent-model-row" variant="primary">
                        {m.model_apply()}
                    </Button>
                </>
            }
        >
            <form
                id="agent-model-row"
                className="grid gap-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    const next = { ...row };
                    delete next.harness;
                    delete next.model;
                    delete next.thinking;
                    try {
                        onApply({
                            ...next,
                            ...(harness && { harness }),
                            ...(model.trim() && { model: model.trim() }),
                            ...(thinking && { thinking }),
                        });
                    } catch {
                        setInvalid(true);
                    }
                }}
            >
                <Field label={m.model_harness()}>
                    {(control) => (
                        <Select
                            {...control}
                            value={harness}
                            onChange={(event) => {
                                setHarness(event.target.value);
                            }}
                        >
                            <option value="">{m.model_any_harness()}</option>
                            {row.harness && !harnesses.includes(row.harness) && (
                                <option value={row.harness}>{harnessNames.get(row.harness) ?? row.harness}</option>
                            )}
                            {harnesses.map((id) => (
                                <option key={id} value={id}>
                                    {harnessNames.get(id) ?? id}
                                </option>
                            ))}
                        </Select>
                    )}
                </Field>
                <Field label={m.model_id()} {...(invalid ? { error: m.model_invalid_id() } : {})}>
                    {(control) => (
                        <>
                            <Input
                                list={modelList}
                                {...control}
                                value={model}
                                placeholder={m.model_any()}
                                autoComplete="off"
                                onChange={(event) => {
                                    setModel(event.target.value);
                                    setInvalid(false);
                                }}
                            />
                            <datalist id={modelList}>
                                {suggestions.map((id) => (
                                    <option key={id} value={id} />
                                ))}
                            </datalist>
                        </>
                    )}
                </Field>
                <Field label={m.model_thinking()}>
                    {(control) => (
                        <Select
                            {...control}
                            value={thinking}
                            onChange={(event) => {
                                setThinking(event.target.value);
                            }}
                        >
                            <option value="">{m.model_any_thinking()}</option>
                            {row.thinking && !thinkingLevels.includes(row.thinking) && (
                                <option value={row.thinking}>{row.thinking}</option>
                            )}
                            {thinkingLevels.map((level) => (
                                <option key={level} value={level}>
                                    {level}
                                </option>
                            ))}
                        </Select>
                    )}
                </Field>
            </form>
        </Dialog>
    );
}

export function ModelSettings({
    source,
    editable,
    onChange,
}: {
    source: string;
    editable: boolean;
    onChange: (source: string) => void;
}) {
    const [editing, setEditing] = useState<number | null>(null);
    const language = useEngineBookLanguage();
    const draft = agentBookModel(source, language);
    if (draft === null) return <p className="text-sm text-text-muted">{m.model_repair_book()}</p>;
    const { rows } = draft;
    const replace = (next: readonly ModelRow[]) => {
        onChange(draft.replace(next));
        setEditing(null);
    };
    return (
        <div className="grid gap-3">
            <ul className="grid gap-2">
                {rows.map((row, index) => (
                    <li key={index} className="flex flex-wrap items-center gap-2">
                        <span className="me-auto break-all text-sm">{rowLabel(row)}</span>
                        {editable && (
                            <Button
                                size="sm"
                                onClick={() => {
                                    setEditing(index);
                                }}
                            >
                                {m.model_edit()}
                            </Button>
                        )}
                        {editable && rows.length > 1 && (
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                    replace(rows.filter((_, position) => index !== position));
                                }}
                            >
                                {m.model_remove()}
                            </Button>
                        )}
                    </li>
                ))}
            </ul>
            {editable && (
                <div className="flex flex-wrap gap-2">
                    <Button
                        size="sm"
                        onClick={() => {
                            setEditing(rows.length);
                        }}
                    >
                        {m.model_add()}
                    </Button>
                    {rows.some((row) => Object.keys(row).length > 0) && (
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                                replace([{}]);
                            }}
                        >
                            {m.model_use_any()}
                        </Button>
                    )}
                </div>
            )}
            {editable && editing !== null && (
                <RowDialog
                    row={rows[editing] ?? {}}
                    harnesses={language?.harnesses ?? LEGACY_HARNESSES}
                    thinkingLevels={language?.thinkingLevels ?? LEGACY_THINKING_LEVELS}
                    onClose={() => {
                        setEditing(null);
                    }}
                    onApply={(next) => {
                        if (editing < rows.length) replace(rows.map((row, index) => (index === editing ? next : row)));
                        else if (rows.length === 1 && Object.keys(rows[0] ?? {}).length === 0) replace([next]);
                        else replace([...rows, next]);
                    }}
                />
            )}
        </div>
    );
}
