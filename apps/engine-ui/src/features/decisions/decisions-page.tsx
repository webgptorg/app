import type { Decision, DecisionMutation } from '@ptbk/engine-api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useEngineApi } from '../../app/engine-api-context';
import { unwrap } from '../../app/api-errors';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { decisionListOptions } from './decisions-feature';

function DecisionCard({ item, canWrite }: { item: Decision; canWrite: boolean }) {
    const api = useEngineApi();
    const cache = useQueryClient();
    const canReadTasks = useAllows({ permission: 'tasks.read' });
    const [choices, setChoices] = useState<string[]>([]);
    const [answer, setAnswer] = useState('');
    const [comment, setComment] = useState('');
    const [future, setFuture] = useState(true);
    const [rule, setRule] = useState('');
    const mutation = useMutation({
        mutationFn: async (body: DecisionMutation) =>
            unwrap(await api.decisions.mutate(body, new AbortController().signal)),
        onSuccess: () => {
            void cache.invalidateQueries({ queryKey: ['decisions'] });
            setComment('');
        },
    });
    function submit(kind: DecisionMutation['kind']) {
        mutation.mutate({
            name: item.name,
            revision: item.revision,
            kind,
            ...(comment.trim() ? { comment } : {}),
            ...(kind === 'answer'
                ? { ...(answer.trim() ? { answer } : { choices }), future, ...(future && rule.trim() ? { rule } : {}) }
                : {}),
        });
    }
    const selected = (key: string) => {
        setChoices((previous) =>
            item.multiple
                ? previous.includes(key)
                    ? previous.filter((value) => value !== key)
                    : [...previous, key]
                : [key],
        );
    };
    const button = 'rounded-md border px-3 py-2 text-sm disabled:opacity-50';
    return (
        <article className="space-y-4 rounded-lg border p-5">
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="font-semibold">{item.name}</h2>
                    <p className="text-sm opacity-70">
                        {item.agents.join(', ')} · {new Date(item.createdAt).toLocaleString()}
                    </p>
                </div>
                <span className="rounded border px-2 py-1 text-sm">
                    {m.decision_impact()}: {item.impact ?? m.decision_unknown()} · {item.status}
                </span>
            </header>
            <p className="whitespace-pre-wrap">{item.summary}</p>
            {item.recommendation && (
                <p className="text-sm">
                    <strong>{m.decision_recommendation()}: </strong>
                    {item.recommendation}
                </p>
            )}
            {item.tasks.length > 0 && (
                <p className="text-sm">
                    {m.nav_tasks()}:{' '}
                    {item.tasks.map((task) =>
                        canReadTasks ? (
                            <Link key={task} to="/tasks" search={{ q: task }} className="mr-2 underline">
                                {task}
                            </Link>
                        ) : (
                            <span key={task} className="mr-2">
                                {task}
                            </span>
                        ),
                    )}
                </p>
            )}
            {item.chats.length > 0 && (
                <p className="text-sm">
                    {m.nav_chats()}:{' '}
                    {item.chats.map((chat) => (
                        <Link key={chat} to="/chats/$chatId" params={{ chatId: chat }} className="mr-2 underline">
                            {chat}
                        </Link>
                    ))}
                </p>
            )}
            {item.activities.length > 0 && (
                <p className="text-sm">
                    {m.nav_activity()}: {item.activities.join(', ')}
                </p>
            )}
            {canWrite && item.status !== 'archived' && (
                <fieldset disabled={mutation.isPending} className="space-y-3">
                    <legend className="font-medium">{m.decision_options()}</legend>
                    {item.options.map((option) => (
                        <label key={option.key} className="flex cursor-pointer gap-3 rounded border p-3">
                            <input
                                type={item.multiple ? 'checkbox' : 'radio'}
                                name={item.name}
                                checked={choices.includes(option.key)}
                                onChange={() => {
                                    setAnswer('');
                                    selected(option.key);
                                }}
                            />
                            <span className="font-bold">
                                {option.label}
                                <span className="block whitespace-pre-wrap text-sm font-normal opacity-80">
                                    {option.detail}
                                </span>
                            </span>
                        </label>
                    ))}
                    <label className="block text-sm">
                        {m.decision_other()}
                        <textarea
                            className="mt-1 w-full rounded border bg-transparent p-2"
                            value={answer}
                            onChange={(event) => {
                                setAnswer(event.target.value);
                                setChoices([]);
                            }}
                        />
                    </label>
                    <label className="block text-sm">
                        {m.decision_comment()}
                        <textarea
                            className="mt-1 w-full rounded border bg-transparent p-2"
                            value={comment}
                            onChange={(event) => {
                                setComment(event.target.value);
                            }}
                        />
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                        <input
                            type="checkbox"
                            checked={future}
                            onChange={(event) => {
                                setFuture(event.target.checked);
                            }}
                        />
                        {m.decision_future()}
                    </label>
                    {future && (
                        <label className="block text-sm">
                            {m.decision_rule()}
                            <input
                                className="mt-1 w-full rounded border bg-transparent p-2"
                                value={rule}
                                onChange={(event) => {
                                    setRule(event.target.value);
                                }}
                            />
                        </label>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <button
                            className={button + ' font-semibold'}
                            disabled={!choices.length && !answer.trim()}
                            onClick={() => {
                                submit('answer');
                            }}
                        >
                            {m.decision_answer()}
                        </button>
                        <button
                            className={button}
                            disabled={!comment.trim()}
                            onClick={() => {
                                submit('comment');
                            }}
                        >
                            {m.decision_comment()}
                        </button>
                        {item.status === 'pending' && (
                            <button
                                className={button}
                                onClick={() => {
                                    submit('defer');
                                }}
                            >
                                {m.decision_defer()}
                            </button>
                        )}
                        {item.status === 'answered' && (
                            <button
                                className={button}
                                onClick={() => {
                                    submit('revoke');
                                }}
                            >
                                {m.decision_revoke()}
                            </button>
                        )}
                        {item.status === 'revoked' && (
                            <button
                                className={button}
                                onClick={() => {
                                    submit('reopen');
                                }}
                            >
                                {m.decision_reopen()}
                            </button>
                        )}
                        {item.status !== 'pending' && (
                            <button
                                className={button}
                                onClick={() => {
                                    submit('archive');
                                }}
                            >
                                {m.decision_archive()}
                            </button>
                        )}
                    </div>
                    {mutation.error && (
                        <p role="alert" className="text-sm text-red-600">
                            {String(mutation.error)}
                        </p>
                    )}
                </fieldset>
            )}
            {canWrite && item.status === 'archived' && (
                <button
                    className={button}
                    disabled={mutation.isPending}
                    onClick={() => {
                        submit('reopen');
                    }}
                >
                    {m.decision_reopen()}
                </button>
            )}
            <details className="border-t pt-3">
                <summary className="cursor-pointer font-medium">{m.decision_details()}</summary>
                <p className="mt-2 whitespace-pre-wrap">{item.context}</p>
                <p className="mt-2 whitespace-pre-wrap text-sm">{item.impactReason}</p>
            </details>
            {(item.history.length > 0 || !!item.reviews?.length) && (
                <details open={item.status !== 'pending'}>
                    <summary className="cursor-pointer font-medium">{m.decision_history()}</summary>
                    {item.suspended ? <p className="text-sm">{m.decision_autonomy_suspended()}</p> : null}
                    <ol className="space-y-2 pt-2">
                        {item.history.map((event, index) => (
                            <li key={index} className="rounded border p-2 text-sm">
                                <strong>{event.actor.name}</strong> · {event.actor.via} ·{' '}
                                {new Date(event.at).toLocaleString()} · {event.kind}
                                <div className="whitespace-pre-wrap">
                                    {event.answer ??
                                        event.choices
                                            ?.map(
                                                (key) =>
                                                    item.options.find((option) => option.key === key)?.label ?? key,
                                            )
                                            .join(', ')}
                                </div>
                                <div>{event.comment}</div>
                                <div>{event.rule}</div>
                                {event.supersedes?.map((name) => (
                                    <Link key={name} to="/decisions" search={{ name }}>
                                        {name}
                                    </Link>
                                ))}
                                {event.chat ? (
                                    <div>
                                        {m.nav_chats()}: {event.chat}
                                    </div>
                                ) : null}
                                {event.expiresAt ? (
                                    <div>
                                        {m.decision_autonomy_expiry()}: {new Date(event.expiresAt).toLocaleString()}
                                    </div>
                                ) : null}
                            </li>
                        ))}
                        {item.reviews?.map((review, index) => (
                            <li key={`review-${String(index)}`} className="rounded border p-2 text-sm">
                                <strong>{review.agent}</strong> · {m.decision_autonomy_agent_review()} ·{' '}
                                {new Date(review.at).toLocaleString()} · {review.kind}
                                <div>{review.reason}</div>
                            </li>
                        ))}
                    </ol>
                </details>
            )}
        </article>
    );
}

const route = getRouteApi('/decisions');

export function DecisionsPage() {
    const name = route.useSearch().name;
    const query = useQuery(decisionListOptions(useEngineApi()));
    const canWrite = useAllows({ permission: 'chats.write' });
    const [history, setHistory] = useState(false);
    const items =
        query.data?.items.filter((item) =>
            name ? item.name === name : history ? item.status !== 'pending' : item.status === 'pending',
        ) ?? [];
    return (
        <section className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
            <header className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-2xl font-semibold">
                    {m.nav_decisions()} ({query.data?.pending ?? '…'})
                </h1>
                {name ? (
                    <Link to="/decisions" search={{}} className="rounded border px-3 py-2 text-sm">
                        {m.decision_pending()}
                    </Link>
                ) : (
                    <button
                        className="rounded border px-3 py-2 text-sm"
                        onClick={() => {
                            setHistory(!history);
                        }}
                    >
                        {history ? m.decision_pending() : m.decision_history()}
                    </button>
                )}
            </header>
            {query.isPending && <p role="status">…</p>}
            {query.error && <p role="alert">{String(query.error)}</p>}
            {!query.isPending && !query.error && !items.length && <p>{m.decision_empty()}</p>}
            {items.map((item) => (
                <DecisionCard key={item.name + item.revision} item={item} canWrite={canWrite} />
            ))}
        </section>
    );
}
