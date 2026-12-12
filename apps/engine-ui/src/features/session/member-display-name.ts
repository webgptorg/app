import type { Role } from '@ptbk/engine-api';

import { m } from '../../paraglide/messages';
import { getLocale } from '../../paraglide/runtime';

type DisplayNameFallback = Readonly<{ names: readonly string[]; translate: () => string }>;
type MemberLabel = Readonly<{ displayName: string; role: Role; dashboardUserId?: string | null }>;

const INVITED_MEMBER = 'Invited member';

/** Localize a generated label without treating a real name shared by another role as a placeholder. */
const ROLE_DISPLAY_NAME_FALLBACKS: Readonly<Partial<Record<Role, DisplayNameFallback>>> = {
    owner: { names: ['Owner', 'Local owner'], translate: m.role_owner },
};

/** Localize legacy labels without using them to decide what someone can do. */
export function memberDisplayName(member: MemberLabel): string {
    if (getLocale() !== 'cs' || member.dashboardUserId != null) return member.displayName;
    const fallback = ROLE_DISPLAY_NAME_FALLBACKS[member.role];
    if (fallback?.names.includes(member.displayName)) return fallback.translate();
    return member.displayName === INVITED_MEMBER ? m.member_default_invited() : member.displayName;
}

/** Older engines cannot distinguish a generated name from a chosen one. Omit placeholders from their greetings. */
export function isDefaultMemberDisplayName({ displayName, role }: MemberLabel): boolean {
    return (
        ROLE_DISPLAY_NAME_FALLBACKS[role]?.names.includes(displayName) === true ||
        displayName === INVITED_MEMBER ||
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(displayName)
    );
}
