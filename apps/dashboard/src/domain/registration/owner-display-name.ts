import type { UserRecord } from '../auth/records';

const SHARED_MAILBOXES = new Set([
    'admin',
    'billing',
    'contact',
    'hello',
    'info',
    'noreply',
    'office',
    'sales',
    'support',
    'team',
]);

/** Use a plausible personal handle as an editable hint, never the address or a lookup on the engine. */
export function suggestOwnerDisplayName(
    user: Pick<UserRecord, 'email' | 'emailVerifiedAt'> | null,
): string | undefined {
    if (user === null || user.emailVerifiedAt === null) return undefined;
    const local = user.email.slice(0, user.email.indexOf('@')).replace(/\+.*/u, '');
    if (
        !/^\p{L}[\p{L}\p{M}]*(?:[._-]\p{L}[\p{L}\p{M}]*)*$/u.test(local) ||
        SHARED_MAILBOXES.has(local.replace(/[._-]/gu, '').toLowerCase())
    ) {
        return undefined;
    }
    const name = local
        .split(/[._-]/u)
        .map((part) => part.replace(/^\p{L}/u, (initial) => initial.toUpperCase()))
        .join(' ');
    return name.length <= 256 ? name : undefined;
}
