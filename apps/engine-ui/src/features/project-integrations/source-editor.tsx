import { ProjectIntegrationInput, ProjectIntegrationName } from '@ptbk/engine-api';
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea } from '@ptbk/ui';
import { useState } from 'react';

import { m } from '../../paraglide/messages';
import { useProjectAction } from './use-project-action';
import { transportLabel } from './source-details';

function validSource(value: string, skill: boolean) {
    if (!value || /[?#]/.test(value)) return false;
    if (skill && !value.includes('://')) return true;
    try {
        const address = new URL(value);
        return (
            (address.protocol === 'https:' || address.protocol === 'http:') &&
            !address.username &&
            !address.password &&
            !/[\s\\]/.test(value)
        );
    } catch {
        return false;
    }
}

export interface EditorTarget {
    readonly initial: ProjectIntegrationInput;
    readonly editing: boolean;
}

export function SourceEditor({
    target,
    existing,
    onClose,
}: {
    readonly target: EditorTarget;
    readonly existing: readonly string[];
    readonly onClose: () => void;
}) {
    const { initial, editing } = target;
    const action = useProjectAction();
    const [kind, setKind] = useState(initial.kind);
    const [name, setName] = useState(initial.name);
    const [url, setUrl] = useState(initial.url ?? '');
    const [command, setCommand] = useState(initial.command ?? '');
    const [args, setArgs] = useState(initial.args?.join('\n') ?? '');
    const [envKey, setEnvKey] = useState(initial.envKey ?? '');
    const [enabled, setEnabled] = useState(initial.enabled);
    const skill = kind === 'skill';
    const local = kind === 'stdio';
    const nameError =
        !editing && existing.includes(name)
            ? m.integration_name_taken_field()
            : name && !ProjectIntegrationName.safeParse(name).success
              ? m.sources_name_hint()
              : undefined;
    const urlError = !local && url && !validSource(url.trim(), skill) ? m.sources_url_invalid() : undefined;
    const candidate = ProjectIntegrationInput.safeParse({
        name,
        kind,
        enabled,
        ...(local
            ? { command: command.trim(), args: args === '' ? [] : args.split('\n'), envKey: envKey.trim() || undefined }
            : { url: url.trim() }),
        ...(initial.credential && (!skill || url.includes('://'))
            ? { credential: editing ? initial.credential : name }
            : {}),
    });
    function save() {
        if (candidate.success && !nameError && !urlError) action.run({ op: 'save', item: candidate.data }, onClose);
    }
    return (
        <Dialog
            open
            title={
                editing ? m.integration_edit_title({ name }) : skill ? m.sources_add_skill() : m.sources_add_server()
            }
            description={m.sources_public()}
            onClose={onClose}
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        {m.integration_cancel()}
                    </Button>
                    <Button
                        variant="primary"
                        loading={action.pending}
                        disabled={!candidate.success || !!nameError || !!urlError}
                        onClick={save}
                    >
                        {m.integration_save()}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-4">
                <Field
                    label={m.integration_name_label()}
                    required
                    hint={editing || nameError ? undefined : m.sources_name_hint()}
                    error={nameError}
                >
                    {(control) => (
                        <Input
                            {...control}
                            readOnly={editing}
                            value={name}
                            maxLength={64}
                            onChange={(event) => {
                                setName(event.target.value);
                            }}
                        />
                    )}
                </Field>
                {!skill ? (
                    <Field label={m.sources_transport()}>
                        {(control) => (
                            <Select
                                {...control}
                                value={kind}
                                onChange={(event) => {
                                    const value = event.target.value;
                                    if (value === 'http' || value === 'sse' || value === 'stdio') setKind(value);
                                }}
                            >
                                {(['http', 'sse', 'stdio'] as const).map((option) => (
                                    <option key={option} value={option}>
                                        {transportLabel(option)}
                                    </option>
                                ))}
                            </Select>
                        )}
                    </Field>
                ) : null}
                {local ? (
                    <>
                        <Field label={m.sources_command()} hint={m.sources_command_hint()} required>
                            {(control) => (
                                <Input
                                    {...control}
                                    value={command}
                                    spellCheck={false}
                                    maxLength={4096}
                                    onChange={(event) => {
                                        setCommand(event.target.value);
                                    }}
                                />
                            )}
                        </Field>
                        <Field label={m.sources_arguments()} hint={m.sources_args_hint()}>
                            {(control) => (
                                <Textarea
                                    {...control}
                                    rows={3}
                                    value={args}
                                    spellCheck={false}
                                    onChange={(event) => {
                                        setArgs(event.target.value);
                                    }}
                                />
                            )}
                        </Field>
                        <Field
                            label={m.sources_env()}
                            hint={m.sources_env_hint()}
                            error={envKey && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envKey) ? m.sources_invalid() : undefined}
                        >
                            {(control) => (
                                <Input
                                    {...control}
                                    value={envKey}
                                    spellCheck={false}
                                    maxLength={128}
                                    onChange={(event) => {
                                        setEnvKey(event.target.value);
                                    }}
                                />
                            )}
                        </Field>
                    </>
                ) : (
                    <Field
                        label={skill ? m.sources_skill_source() : m.integration_url_label()}
                        hint={skill ? m.sources_skill_hint() : m.sources_url_hint()}
                        required
                        error={urlError}
                    >
                        {(control) => (
                            <Input
                                {...control}
                                value={url}
                                maxLength={2048}
                                spellCheck={false}
                                onChange={(event) => {
                                    setUrl(event.target.value);
                                }}
                            />
                        )}
                    </Field>
                )}
                <Checkbox
                    checked={enabled}
                    onChange={(event) => {
                        setEnabled(event.target.checked);
                    }}
                    label={m.sources_enabled()}
                    description={editing ? m.sources_edit_notice() : m.sources_intro()}
                />
            </div>
        </Dialog>
    );
}
