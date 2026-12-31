import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CircleCheck } from 'lucide-react';
import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { decisionListOptions, DECISIONS_REQUIREMENT } from './decisions-feature';

/** Both directions of the relationship, without embedding a second copy of the decision in the chat/task. */
export function LinkedDecisions({
    chat,
    task,
    activity,
}: {
    readonly chat?: string;
    readonly task?: string;
    readonly activity?: string;
}) {
    const allowed = useAllows(DECISIONS_REQUIREMENT);
    const query = useQuery({ ...decisionListOptions(useEngineApi()), enabled: allowed });
    const items = allowed
        ? (query.data?.items.filter(
              (item) =>
                  (chat !== undefined && item.chats.includes(chat)) ||
                  (task !== undefined && item.tasks.includes(task)) ||
                  (activity !== undefined && item.activities.includes(activity)),
          ) ?? [])
        : [];
    if (!items.length) return null;
    return (
        <section aria-label={m.nav_decisions()} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <CircleCheck className="size-4" aria-hidden />
            <span className="font-medium">{m.nav_decisions()}:</span>
            {items.map((item) => (
                <Link
                    key={item.name}
                    to="/decisions"
                    search={{ name: item.name }}
                    className="rounded border border-hairline px-2 py-1 underline"
                >
                    {item.summary}
                </Link>
            ))}
        </section>
    );
}
