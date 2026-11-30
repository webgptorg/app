import type { StatusTone } from '@ptbk/ui';

import { m } from '../../../paraglide/messages';
import type { Locale } from '../../../paraglide/runtime';
import type { LicenseView } from '../../../shared/api/routes';

/** Where a part of the label starts that describes the licence rather than names it: "Business – zkušební období". */
const QUALIFIER = /\s+[–—(-]/u;
const PRODUCT_NAME = /^[A-Za-z][A-Za-z0-9 +]{0,31}$/;

/**
 * The plan name in the website's label, for a reader who doesn't read Czech. `display.label` is Czech presentation
 * text, never an identifier ("Business", "Business – zkušební období", "2 aktivní licence", "Platnost licence
 * skončila"), so English shows only a leading name in plain Latin letters that isn't itself about licences; anything
 * else is left to the status.
 */
export function productName(label: string | null): string | null {
    if (label === null) return null;
    const head = label.split(QUALIFIER)[0]?.trim() ?? '';
    return PRODUCT_NAME.test(head) && !/licen/iu.test(head) ? head : null;
}

/** The website's label where it can be read as written, its plan name in English, or null to name it generically. */
export function localizedLabel(label: string | null, locale: Locale): string | null {
    return locale === 'cs' ? label : productName(label);
}

export interface LicenseBadge {
    /** The plan's name, or a generic one. */
    readonly name: string;
    /** The state in words beside the name; null where the name already says it or the licence is simply active. */
    readonly state: { readonly tone: StatusTone; readonly label: string } | null;
    readonly held: boolean;
}

const STATES: Readonly<
    Record<'trial' | 'scheduled' | 'expired', { readonly tone: StatusTone; readonly label: () => string }>
> = {
    trial: { tone: 'info', label: () => m.license_status_trial() },
    scheduled: { tone: 'waiting', label: () => m.license_status_scheduled() },
    expired: { tone: 'neutral', label: () => m.license_status_expired() },
};

/**
 * The header's licence line, or null where there is nothing to show: no licence, or none known (loading, the website
 * not answering yet). Nothing for an organization without a licence, so the header never nags.
 */
export function licenseBadge(license: Pick<LicenseView, 'status' | 'label'>, locale: Locale): LicenseBadge | null {
    const { status } = license;
    if (status === null || status === 'none') return null;
    const written = locale === 'cs' ? license.label : null;
    const name = written ?? productName(license.label) ?? m.license_plan_generic();
    return {
        name,
        // The Czech label already says "trial" or "ended" in its own words.
        state:
            status === 'active' || written !== null
                ? null
                : { tone: STATES[status].tone, label: STATES[status].label() },
        held: status === 'active' || status === 'trial',
    };
}
