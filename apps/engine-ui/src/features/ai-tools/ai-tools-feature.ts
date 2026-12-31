import { useQueryClient } from '@tanstack/react-query';

import { availabilityLabel } from '../../app/harness-availability';
import { useEngineEvents } from '../../app/engine-events-context';
import { defineFeature } from '../../app/registry/feature';
import type { Attention } from '../../app/registry/feature';
import { m } from '../../paraglide/messages';
import { problemLabel, statusLabel } from './ai-tool-labels';
import { HARNESS_TOOLS_READ, harnessToolKeys, needsSignIn, useHarnessTools } from './ai-tools-queries';

/** Surface operational errors as well as sign-in problems using the same evidence as Settings. */
function useHarnessToolsAttention(): Attention {
    const tools = useHarnessTools().data?.items;
    const affected = (tools ?? []).filter(
        (tool) =>
            tool.status !== 'disabled' &&
            tool.status !== 'not-configured' &&
            (needsSignIn(tool) || tool.status === 'error' || tool.availability !== undefined),
    );
    const signInOnly = affected.length > 0 && affected.every(needsSignIn);
    const count = affected.length;
    return {
        count,
        to: '/settings/ai-tools',
        pending: tools === undefined,
        label: signInOnly ? m.ai_tools_attention({ count }) : m.ai_tools_problem_attention({ count }),
        tone: affected.some(needsSignIn) ? 'danger' : 'warning',
        detail: affected
            .map((tool) => {
                const reason =
                    tool.availability !== undefined
                        ? availabilityLabel(tool.availability.kind)
                        : tool.problem !== null
                          ? problemLabel(tool.problem.code)
                          : statusLabel(tool.status);
                return m.ai_tools_attention_detail({ name: tool.name, reason });
            })
            .join(' · '),
    };
}

/** `ai-tool.changed` carries only the tool's ID; the list is short, so it is read again whole. */
function useHarnessToolsEventSync(): void {
    const queryClient = useQueryClient();
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: harnessToolKeys.all });
    };
    useEngineEvents({
        onEvent: (event) => {
            if (event.type === 'ai-tool.changed') refresh();
        },
        onReconnect: refresh,
    });
}

/**
 * The project's AI tools (`ai-tools@1`): their status, Check now, and signing one in again or with an API key, so a
 * project on a server never needs its terminal for that. A page under Settings, with no entry of its own in the
 * navigation; Home links to it for operational problems; a failed chat reply links to it for sign-in.
 */
export const aiToolsFeature = defineFeature({
    id: 'ai-tools',
    requires: HARNESS_TOOLS_READ,
    commands: [
        {
            id: 'ai-tools.open',
            label: m.ai_tools_title,
            keywords: () => [m.nav_settings(), m.ai_tools_keywords()],
            to: '/settings/ai-tools',
        },
    ],
    attention: {
        id: 'ai-tools.attention',
        useAttention: useHarnessToolsAttention,
        label: (count) => m.ai_tools_attention({ count }),
    },
    eventSync: { useEventSync: useHarnessToolsEventSync },
});
