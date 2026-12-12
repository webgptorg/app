import { legacyEngineCopy } from '../../app/legacy-engine-copy';
import type { PatternCopy } from '../../app/legacy-engine-copy';
import { m } from '../../paraglide/messages';

const exact = new Map([
    [
        'No browser is available for a separate login test here; the login stays unverified.',
        m.wallet_verification_no_browser,
    ],
]);
const patterns: readonly PatternCopy[] = [
    [
        /^No login form was found on (.+) \(also after following its sign-in link\); the login stays unverified\.$/u,
        ([, site = '']) => m.wallet_verification_no_form({ site }),
    ],
    [
        /^The sign-in was not approved(?: within .+)?; the password was accepted, but the login stays unverified\.$/u,
        () => m.wallet_verification_not_approved(),
    ],
    [/^The website rejected this login; update it\.$/u, () => m.wallet_verification_rejected()],
    [
        /^No one-time code was entered(?: within .+)?; the login stays unverified\.$/u,
        () => m.wallet_verification_code_missing(),
    ],
];

export function walletVerificationCopy(text: string): string {
    return legacyEngineCopy(text, exact, patterns);
}
