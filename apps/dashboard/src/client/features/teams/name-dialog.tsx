import { Button, Dialog, Field, Input } from '@ptbk/ui';
import { useRef, useState, type RefObject } from 'react';

import { m } from '../../../paraglide/messages';
import { normalizeEngineLabel } from '../../../shared/engine-label';

interface NameDialogProps<Name extends string> {
    readonly open: boolean;
    readonly title: string;
    readonly description?: string;
    readonly nameLabel: string;
    readonly nameHint?: string;
    readonly invalidName: string;
    readonly parseName: (normalized: string) => Name | undefined;
    readonly submitLabel: string;
    readonly initial?: string;
    /** A suggested name rather than the current one: selected, so typing replaces it and Enter keeps it. */
    readonly suggested?: boolean;
    readonly pending?: boolean;
    readonly onSubmit: (name: Name) => void;
    readonly onClose: () => void;
}

/** Projects and teams have different length limits, but use the same keyboard and validation interaction. */
export function NameDialog<Name extends string>(props: NameDialogProps<Name>) {
    const input = useRef<HTMLInputElement>(null);
    return (
        <Dialog
            open={props.open}
            onClose={props.onClose}
            title={props.title}
            {...(props.description === undefined ? {} : { description: props.description })}
            {...(props.suggested === true ? { initialFocusRef: input } : {})}
            size="sm"
        >
            <NameForm {...props} input={input} />
        </Dialog>
    );
}

function NameForm<Name extends string>(
    props: NameDialogProps<Name> & { readonly input: RefObject<HTMLInputElement | null> },
) {
    const [typed, setTyped] = useState(props.initial ?? '');
    const [submitted, setSubmitted] = useState(false);
    const parsed = props.parseName(normalizeEngineLabel(typed));
    return (
        <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(event) => {
                event.preventDefault();
                setSubmitted(true);
                if (parsed !== undefined) {
                    props.onSubmit(parsed);
                } else {
                    props.input.current?.focus();
                }
            }}
        >
            <Field
                label={props.nameLabel}
                hint={props.nameHint}
                {...(submitted && parsed === undefined ? { error: props.invalidName } : {})}
            >
                {(control) => (
                    <Input
                        {...control}
                        ref={props.input}
                        value={typed}
                        autoComplete="off"
                        onFocus={(event) => {
                            if (props.suggested === true) event.currentTarget.select();
                        }}
                        onChange={(event) => {
                            setTyped(event.target.value);
                        }}
                    />
                )}
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={props.onClose}>
                    {m.team_cancel()}
                </Button>
                <Button type="submit" variant="primary" loading={props.pending ?? false}>
                    {props.submitLabel}
                </Button>
            </div>
        </form>
    );
}
