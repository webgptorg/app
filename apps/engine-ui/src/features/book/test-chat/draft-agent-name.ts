import { agentBookName } from '../language/agent-book';

/** Read the display name for both canonical declarations and the former plain-name syntax. */
export function draftAgentName(source: string): string | null {
    return agentBookName(source);
}
