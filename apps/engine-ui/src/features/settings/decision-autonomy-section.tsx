import { AUTONOMY_PRESETS, KNOWN_CAPABILITIES, type DecisionPolicy } from '@ptbk/engine-api';
import { Button, Combobox, Input, Section } from '@ptbk/ui';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';

const queryKey = ['decision-autonomy'] as const;
const modeNames = {
    cautious: m.decision_autonomy_cautious,
    balanced: m.decision_autonomy_balanced,
    autonomous: m.decision_autonomy_autonomous,
};
export function DecisionAutonomySection() {
    const allowed = useAllows({ capability: KNOWN_CAPABILITIES.decisionAutonomy, permission: 'settings.manage' });
    const api = useEngineApi();
    const policy = useQuery({
        queryKey,
        enabled: allowed,
        queryFn: async ({ signal }) => unwrap(await api.decisions.getPolicy(signal)),
    });
    if (!allowed) return null;
    return (
        <Section title={m.decision_autonomy_title()} description={m.decision_autonomy_hint()}>
            {policy.isError ? (
                <p role="alert">{m.decision_autonomy_error()}</p>
            ) : policy.data ? (
                <PolicyForm key={JSON.stringify(policy.data)} current={policy.data} />
            ) : (
                <p>{m.decision_autonomy_loading()}</p>
            )}
        </Section>
    );
}
function PolicyForm({ current }: { readonly current: DecisionPolicy }) {
    const [draft, setDraft] = useState(current);
    const api = useEngineApi();
    const cache = useQueryClient();
    const save = useMutation({
        mutationFn: async (value: DecisionPolicy) =>
            unwrap(await api.decisions.setPolicy(value, AbortSignal.timeout(30_000))),
        onSuccess: (value) => cache.setQueryData(queryKey, value),
    });
    const valid =
        Number.isFinite(draft.lowImpact) &&
        draft.lowImpact >= 0 &&
        Number.isFinite(draft.highImpact) &&
        draft.highImpact >= draft.lowImpact &&
        Number.isSafeInteger(draft.sampleSize) &&
        draft.sampleSize >= 2;
    return (
        <div className="flex flex-col gap-3">
            <Combobox
                value={draft.mode}
                options={Object.keys(AUTONOMY_PRESETS).map((key) => ({
                    value: key,
                    label: modeNames[key as DecisionPolicy['mode']](),
                }))}
                onChange={(value) => {
                    if (Object.hasOwn(AUTONOMY_PRESETS, value)) {
                        const mode = value as DecisionPolicy['mode'];
                        setDraft({ mode, ...AUTONOMY_PRESETS[mode] });
                    }
                }}
                aria-label={m.decision_autonomy_title()}
            />
            <details>
                <summary>{m.decision_autonomy_advanced()}</summary>
                <div className="mt-2 grid gap-2">
                    {(
                        [
                            ['lowImpact', m.decision_autonomy_low()],
                            ['highImpact', m.decision_autonomy_high()],
                            ['sampleSize', m.decision_autonomy_samples()],
                        ] as const
                    ).map(([field, label]) => (
                        <label key={field} className="flex items-center justify-between gap-2">
                            {label}
                            <Input
                                className="w-24"
                                type="number"
                                min={field === 'sampleSize' ? 2 : 0}
                                step={field === 'sampleSize' ? 1 : 'any'}
                                value={Number.isNaN(draft[field]) ? '' : draft[field]}
                                onChange={(event) => {
                                    setDraft({
                                        ...draft,
                                        [field]: event.target.value === '' ? Number.NaN : Number(event.target.value),
                                    });
                                }}
                            />
                        </label>
                    ))}
                </div>
            </details>
            {!valid || save.isError ? <p role="alert">{m.decision_autonomy_error()}</p> : null}
            <Button
                className="w-fit"
                disabled={!valid || save.isPending || JSON.stringify(draft) === JSON.stringify(current)}
                onClick={() => {
                    save.mutate(draft);
                }}
            >
                {m.decision_autonomy_save()}
            </Button>
        </div>
    );
}
