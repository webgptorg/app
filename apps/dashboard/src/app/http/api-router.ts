import { Hono } from 'hono';

import { apiRoutes } from '../../shared/api/routes';
import type { EngineCreationPolicy } from '../../domain/registration/engine-creation-policy';
import type { LicenseGate, LicenseService } from '../../domain/licensing/license-service';
import type { DashboardDeps } from '../deps';
import { renderEmail } from '../i18n/render-email';
import { bindAdminEngineRoutes } from './admin-engine-routes';
import { bindAdminOrganizationRoutes } from './admin-organization-routes';
import { bindAdminHostnameRoutes } from './admin-hostname-routes';
import { bindAuthRoutes } from './auth-routes';
import { bindBillingRoutes } from './billing-routes';
import { bindEngineRoutes } from './engine-routes';
import { bindLicensingRoutes } from './licensing-routes';
import type { RouteBinder } from './bind-route';
import { crossSiteRequestGuard } from './csrf';
import { bindNotificationRoutes } from './notification-routes';
import { bindVpsRoutes } from './vps-routes';
import { bindTeamRoutes } from './team-routes';
import { bindUsageRoutes } from './usage-routes';

export const API_MOUNT = '/api';

/** The SPA's own API: every state change must come from the dashboard's own pages. */
export function createApiRouter(
    deps: DashboardDeps & {
        readonly policy: EngineCreationPolicy;
        readonly routes: RouteBinder;
        /** Wherever licences are read (`config.licenses`). */
        readonly licenses: LicenseService | null;
        readonly licenseGate: LicenseGate;
    },
): Hono {
    const router = new Hono();
    router.use('*', crossSiteRequestGuard(deps.config.dashboardOrigin));
    deps.routes.bind(router, API_MOUNT, apiRoutes.getEnvironment, () =>
        Promise.resolve({ kind: 'ok', body: { environment: deps.config.environment } }),
    );
    deps.routes.bind(router, API_MOUNT, apiRoutes.getAbuseContact, () =>
        Promise.resolve({ kind: 'ok', body: { email: deps.config.abuseEmail } }),
    );
    const { billing } = deps;
    const website = deps.config.billing.adapter === 'website' ? deps.config.billing : null;
    const { licensing, licenses } = deps;
    const licenseShown = licensing !== null && licenses !== null;
    bindAuthRoutes(router, API_MOUNT, {
        ...deps,
        billingEnabled: billing !== null,
        licensing: website !== null,
        licenseShown,
    });
    // Not mounted with billing off or website, so every billing route answers 404 like any unknown path.
    if (billing !== null) {
        bindBillingRoutes(router, API_MOUNT, { ...deps, billing });
    }
    // The licence wherever it is read; linking accounts only with billing website, where the website sells (ADR 0021).
    if (licensing !== null && licenses !== null) {
        bindLicensingRoutes(router, API_MOUNT, { ...deps, website, licensing, licenses });
    }
    bindEngineRoutes(router, API_MOUNT, deps);
    bindVpsRoutes(router, API_MOUNT, deps);
    bindTeamRoutes(router, API_MOUNT, deps);
    bindUsageRoutes(router, API_MOUNT, deps);
    bindNotificationRoutes(router, API_MOUNT, deps);
    bindAdminEngineRoutes(router, API_MOUNT, deps);
    bindAdminOrganizationRoutes(router, API_MOUNT, deps);
    bindAdminHostnameRoutes(router, API_MOUNT, deps);
    const { devOutbox } = deps;
    // Not mounted at all otherwise: the fake adapter, and with it this route, exists only in dev (config.ts).
    if (devOutbox !== null && deps.config.adapters.email === 'fake') {
        deps.routes.bind(router, API_MOUNT, apiRoutes.devEmails, ({ input }) => {
            const { to } = input.query;
            const messages = to === undefined ? devOutbox.sent : devOutbox.sentTo(to.trim().toLowerCase());
            return Promise.resolve({
                kind: 'ok',
                body: {
                    emails: messages.map((message) => {
                        const { subject, text } = renderEmail(message);
                        return { template: message.template, to: message.to, locale: message.locale, subject, text };
                    }),
                },
            });
        });
    }
    return router;
}
