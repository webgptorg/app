import { m } from '../../paraglide/messages';
import { getLocale } from '../../paraglide/runtime';

/** The two untagged fallback names used by the engine's first-owner and direct-invite flows. */
export function memberDisplayName(member: {
    readonly displayName: string;
    readonly role: string;
    readonly dashboardUserId?: string | null;
}): string {
    if (getLocale() !== 'cs' || member.dashboardUserId != null) return member.displayName;
    if (member.role === 'owner' && member.displayName === 'Owner') return m.role_owner();
    return member.displayName === 'Invited member' ? m.member_default_invited() : member.displayName;
}
