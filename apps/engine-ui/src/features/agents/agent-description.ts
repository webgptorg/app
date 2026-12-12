import { m } from '../../paraglide/messages';
import { getLocale } from '../../paraglide/runtime';

const CHATTER_DESCRIPTION =
    'You are Chatter, the friendly conversational entry to this project. You talk with the user directly and know whom to ask; you speak for the project. The owner need not know how many tasks, agents or sessions exist: you find out, involve the responsible agent and report back. Agents keep their own authority, and you never bypass it.';

/** Only shipped descriptions are UI copy. The Book and any custom PERSONA stay intact. */
export function agentDescription(agent: {
    readonly origin: string;
    readonly profile: { readonly description: string };
}): string {
    const description = agent.profile.description;
    if (getLocale() !== 'cs') return description;
    if (agent.origin === 'system' && description === 'The engine’s own expert on Promptbook.') {
        return m.agent_system_expert_description();
    }
    if (agent.origin === 'core' && description === CHATTER_DESCRIPTION) return m.agent_core_chatter_description();
    return description;
}
