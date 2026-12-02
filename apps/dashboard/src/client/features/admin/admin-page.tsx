import { Card } from '@ptbk/ui';

import { m } from '../../../paraglide/messages';
import { Link } from '../../core/link';
import { useSession } from '../session/use-session';
import { EngineLookupCard } from './hostnames/engine-lookup-card';
import { Page } from '../shell/page';

/**
 * `/admin`: the platform admin area. Organizations (D-44) and billing problems are listed; engines (suspension, I-05,
 * and custom domains, D-08) are found by ID below.
 */
export function AdminPage() {
    const session = useSession();
    return (
        <Page title={m.admin_title()}>
            <Card title={m.admin_tools_title()}>
                <ul className="flex flex-col gap-4">
                    <li className="flex flex-col gap-1">
                        <Link to="/admin/organizations">{m.admin_orgs_title()}</Link>
                        <span className="text-sm text-text-muted">{m.admin_orgs_summary()}</span>
                    </li>
                    {/* With billing off there are no payments to follow up. */}
                    {session.billingEnabled ? (
                        <li className="flex flex-col gap-1">
                            <Link to="/admin/billing">{m.admin_billing_title()}</Link>
                            <span className="text-sm text-text-muted">{m.admin_billing_summary()}</span>
                        </li>
                    ) : null}
                </ul>
            </Card>
            <EngineLookupCard />
        </Page>
    );
}
