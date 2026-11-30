import { StatusPill } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { Badge, BadgeCheck } from 'lucide-react';

import { m } from '../../../paraglide/messages';
import { useApiClient } from '../../api/api-client-context';
import { licenseQuery } from '../../api/queries';
import { Link } from '../../core/link';
import { useLocale } from '../../i18n/locale';
import { useSession } from '../session/use-session';
import { licenseBadge } from './license-name';

/**
 * The header's licence: the plan's name and, when it isn't simply active, its state, linking to License. Only for those
 * who may read it, and only once the website named a licence: loading, an unanswered website and no licence at all
 * show nothing.
 */
export function LicenseIndicator() {
    const session = useSession();
    const enabled = session.licenseShown && session.activeOrg.permissions.includes('license.read');
    const api = useApiClient();
    const { locale } = useLocale();
    const license = useQuery({ ...licenseQuery(api), enabled });
    const badge = enabled && license.data !== undefined ? licenseBadge(license.data, locale) : null;
    if (badge === null) {
        return null;
    }
    const Icon = badge.held ? BadgeCheck : Badge;
    return (
        <Link
            to="/license"
            variant="standalone"
            title={m.license_status_title()}
            className="inline-flex h-8 max-w-60 min-w-0 items-center gap-1.5 rounded-control px-2 pointer-coarse:h-10 text-sm text-text-muted no-underline hover:bg-hover hover:text-text motion-safe:transition-colors motion-safe:duration-(--motion-state)"
        >
            <Icon
                aria-hidden
                className={`size-4 shrink-0 ${badge.held ? 'text-(--status-success)' : 'text-text-subtle'}`}
            />
            {/* A phone keeps the mark alone; the name is still read out. */}
            <span className="truncate max-sm:sr-only">{badge.name}</span>
            {badge.state === null ? null : (
                <StatusPill tone={badge.state.tone} variant="quiet" className="shrink-0 max-sm:sr-only">
                    {badge.state.label}
                </StatusPill>
            )}
        </Link>
    );
}
