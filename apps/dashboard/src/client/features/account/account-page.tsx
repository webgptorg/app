import { Section } from '@ptbk/ui';
import { Settings2 } from 'lucide-react';

import { m } from '../../../paraglide/messages';
import { useBrowser } from '../../core/browser';
import { ButtonLink } from '../../core/link';
import { useSession } from '../session/use-session';
import { Page } from '../shell/page';
import { CooldownBanner } from './cooldown-banner';
import { PasskeysCard } from './passkeys-card';
import { SessionsCard } from './sessions-card';

/** `/account`: the email, passkeys and sessions of the signed-in person, and the way to their notification settings. */
export function AccountPage() {
    const session = useSession();
    const { now } = useBrowser();
    return (
        <Page title={m.account_title()}>
            <CooldownBanner endsAt={session.user.recoveryCooldownEndsAt} now={now()} />
            <Section title={m.account_email_title()} description={m.account_email_body()} divided={false}>
                <p className="font-medium break-all">{session.user.email}</p>
            </Section>
            <PasskeysCard />
            <SessionsCard />
            {session.activeOrg.permissions.includes('notification.read') ? (
                <Section
                    title={m.notification_settings_title()}
                    description={m.notification_settings_account_body()}
                    actions={
                        <ButtonLink to="/notifications" search={{ settings: 1 }} size="sm">
                            <Settings2 aria-hidden className="size-4" />
                            {m.notification_settings_manage()}
                        </ButtonLink>
                    }
                />
            ) : null}
        </Page>
    );
}
