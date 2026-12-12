import type { Role } from '@ptbk/engine-api';

import { m } from '../../paraglide/messages';
import { getLocale } from '../../paraglide/runtime';

type DisplayNameFallback = Readonly<{ name: string; translate: () => string }>;

/** Localize a generated label without treating a real name shared by another role as a placeholder. */
const ROLE_DISPLAY_NAME_FALLBACKS: Readonly<Partial<Record<Role, DisplayNameFallback>>> = {
    owner: { name: 'Owner', translate: m.role_owner },
};

/** The two untagged fallback names used by the engine's first-owner and direct-invite flows. */
export function memberDisplayName(member: {
    readonly displayName: string;
    readonly role: Role;
    readonly dashboardUserId?: string | null;
}): string {
    if (getLocale() !== 'cs' || member.dashboardUserId != null) return member.displayName;
    const fallback = ROLE_DISPLAY_NAME_FALLBACKS[member.role];
    if (fallback?.name === member.displayName) return fallback.translate();
    return member.displayName === 'Invited member' ? m.member_default_invited() : member.displayName;
}
