import type { Hono } from 'hono';

import { readEngineOverview, readEngineOverviews, type EngineOverview } from '../../domain/engines/engine-overview';
import { renameEngine } from '../../domain/engines/rename-engine';
import { removeEngine } from '../../domain/engines/remove-engine';
import { visibleEngineIds } from '../../domain/teams/teams';
import type { EngineCreationPolicy } from '../../domain/registration/engine-creation-policy';
import { linkCodeIdSchema, type LinkCodeId, type OrgId } from '../../domain/ids';
import { issueLinkCode } from '../../domain/registration/issue-link-code';
import { readLinkCodeStatus } from '../../domain/registration/read-link-code-status';
import { isRemovedReason } from '../../domain/registration/engine-store';
import { apiRoutes, type EngineView, type LinkEligibilityView } from '../../shared/api/routes';
import type { DashboardDeps } from '../deps';
import { resolveLinkCodeView } from './link-code-view';
import type { RouteBinder, RouteResult } from './bind-route';

type LinkDeps = Pick<DashboardDeps, 'config' | 'clock' | 'linkCodes' | 'engines'> & {
    readonly policy: EngineCreationPolicy;
};

/** Entitlements only, for the organization's or a team's link flow; the rate limits answer at issuance. */
export async function linkEligibility(deps: LinkDeps, orgId: OrgId, signal: AbortSignal): Promise<LinkEligibilityView> {
    const decision = await deps.policy.checkEligibility(orgId, signal);
    return {
        eligibility: decision.kind === 'allowed' ? 'allowed' : decision.reason,
        linkCodeTtlS: Math.round(deps.config.linkCodeTtlMs / 1000),
        installGuideUrl: deps.config.installGuideUrl,
    };
}

export async function linkCodeStatus(
    deps: Parameters<typeof readLinkCodeStatus>[0],
    orgId: OrgId,
    linkCodeId: LinkCodeId,
): Promise<RouteResult<typeof apiRoutes.getLinkCode>> {
    const status = await readLinkCodeStatus(deps, orgId, linkCodeId);
    const name =
        status.kind === 'not-found' || status.projectName === undefined ? {} : { projectName: status.projectName };
    switch (status.kind) {
        case 'not-found':
            return { kind: 'problem', status: 404, code: 'not-found' };
        case 'pending':
            return { kind: 'ok', body: { status: 'pending' as const, expiresAt: status.expiresAt, ...name } };
        case 'expired':
            return { kind: 'ok', body: { status: 'expired' as const, ...name } };
        case 'linked':
            return {
                kind: 'ok',
                body: { status: 'linked' as const, engineId: status.engineId, hostname: status.hostname, ...name },
            };
    }
}

export async function cancelLinkCode(
    deps: Pick<DashboardDeps, 'linkCodes' | 'clock'>,
    orgId: OrgId,
    linkCodeId: LinkCodeId,
): Promise<RouteResult<typeof apiRoutes.cancelLinkCode>> {
    const outcome = await deps.linkCodes.cancel(orgId, linkCodeId, deps.clock.nowMs());
    return outcome === 'cancelled'
        ? { kind: 'ok', body: undefined, status: 204 }
        : { kind: 'problem', status: 404, code: 'not-found' };
}

function engineView(overview: EngineOverview): EngineView {
    const { engine, snapshot } = overview;
    const seen = snapshot === null || snapshot.state === 'never-seen' ? null : snapshot;
    return {
        engineId: engine.engineId,
        label: engine.label,
        hostname: engine.hostname,
        customHostnames: [...overview.customHostnames],
        mode: engine.mode,
        registeredVersion: engine.engineVersion,
        status: overview.status,
        suspendedBy: engine.status === 'active' ? null : isRemovedReason(engine.statusReason) ? 'owner' : 'platform',
        createdAt: engine.createdAt,
        lastSeenAt: seen?.lastSeenAt ?? null,
        // Both are null after the retention purge, which keeps only the state and the time last seen.
        heartbeat:
            seen === null || seen.payload === null || seen.lastSeq === null
                ? null
                : { seq: seen.lastSeq, ...seen.payload },
        reachableRelays: overview.reachableRelays,
    };
}

/**
 * The engine routes of `/api` (D-03, D-06). The organization is always the session's active one, never a request field,
 * and every engine is read through the organization-scoped store before anything else is asked about it.
 */
export function bindEngineRoutes(
    router: Hono,
    mount: string,
    deps: Pick<
        DashboardDeps,
        | 'config'
        | 'clock'
        | 'random'
        | 'logger'
        | 'timer'
        | 'linkCodes'
        | 'installReleases'
        | 'engines'
        | 'engineStatus'
        | 'engineHostnames'
        | 'relayPresence'
        | 'teams'
        | 'usage'
        | 'notifications'
    > & {
        readonly policy: EngineCreationPolicy;
        readonly routes: RouteBinder;
    },
): void {
    const bind = deps.routes.bind.bind(deps.routes);

    bind(router, mount, apiRoutes.createLinkCode, async ({ input, request, session }) => {
        const outcome = await issueLinkCode(
            { ...deps, linkCodeTtlMs: deps.config.linkCodeTtlMs },
            { orgId: session.actor.orgId, userId: session.actor.userId },
            input.body?.ownerSetupCommitment ?? null,
            request.signal,
            input.body?.projectName,
        );
        if (outcome.kind === 'issued') {
            request.waitUntil(
                deps.usage.record([
                    {
                        event: 'engine.created',
                        orgId: session.actor.orgId,
                        userId: session.actor.userId,
                        engineId: null,
                        props: { forTeam: false },
                    },
                ]),
            );
            return {
                kind: 'ok',
                body: await resolveLinkCodeView(deps, outcome, request.signal),
            };
        }
        switch (outcome.reason) {
            case 'not-entitled':
            case 'engine-limit':
                return { kind: 'problem', status: 403, code: outcome.reason };
            case 'link-code-limit':
                return { kind: 'problem', status: 409, code: 'link-code-limit' };
            case 'rate-limited':
                return { kind: 'problem', status: 429, code: 'rate-limited' };
        }
    });

    bind(router, mount, apiRoutes.listLinkCodes, async ({ session }) => {
        const pending = await deps.linkCodes.listPending(session.actor.orgId, deps.clock.nowMs());
        return {
            kind: 'ok',
            body: {
                linkCodes: pending.map((code) => ({
                    linkCodeId: code.id,
                    createdAt: code.createdAt,
                    expiresAt: code.expiresAt,
                    ...(code.projectName === undefined ? {} : { projectName: code.projectName }),
                })),
            },
        };
    });

    // Before `getEngine`, whose `:engineId` would otherwise claim the path.
    bind(router, mount, apiRoutes.linkEligibility, async ({ request, session }) => ({
        kind: 'ok',
        body: await linkEligibility(deps, session.actor.orgId, request.signal),
    }));

    bind(router, mount, apiRoutes.getLinkCode, ({ input, session }) =>
        linkCodeStatus(deps, session.actor.orgId, linkCodeIdSchema.parse(input.params.linkCodeId)),
    );

    bind(router, mount, apiRoutes.cancelLinkCode, ({ input, session }) =>
        cancelLinkCode(deps, session.actor.orgId, linkCodeIdSchema.parse(input.params.linkCodeId)),
    );

    bind(router, mount, apiRoutes.listEngines, async ({ session }) => {
        const visible = await visibleEngineIds(deps, session.actor);
        const engines = (await deps.engines.listForOrg(session.actor.orgId)).filter(
            (engine) => visible === null || visible.has(engine.engineId),
        );
        const overviews = await readEngineOverviews(deps, engines);
        return { kind: 'ok', body: { engines: overviews.map(engineView) } };
    });

    bind(router, mount, apiRoutes.getInstallGuide, () =>
        Promise.resolve({ kind: 'ok', body: { url: deps.config.installGuideUrl } }),
    );

    bind(router, mount, apiRoutes.getEngine, async ({ input, session }) => {
        const visible = await visibleEngineIds(deps, session.actor);
        const engine = await deps.engines.findInOrg(session.actor.orgId, input.params.engineId);
        if (engine === null || (visible !== null && !visible.has(engine.engineId))) {
            return { kind: 'problem', status: 404, code: 'not-found' };
        }
        return { kind: 'ok', body: { engine: engineView(await readEngineOverview(deps, engine)) } };
    });

    bind(router, mount, apiRoutes.renameEngine, async ({ input, session }) => {
        const { engineId } = input.params;
        const outcome = await renameEngine(deps, session.actor, engineId, input.body.label);
        const engine = outcome === 'not-found' ? null : await deps.engines.findInOrg(session.actor.orgId, engineId);
        if (engine === null) {
            return { kind: 'problem', status: 404, code: 'not-found' };
        }
        return { kind: 'ok', body: { engine: engineView(await readEngineOverview(deps, engine)) } };
    });

    bind(router, mount, apiRoutes.removeEngine, async ({ input, request, session }) => {
        const { engineId } = input.params;
        const { orgId, userId } = session.actor;
        const outcome = await removeEngine(deps, { orgId, engineId, actor: { kind: 'user', userId } }, (task) => {
            request.waitUntil(task);
        });
        const engine = outcome === 'not-found' ? null : await deps.engines.findInOrg(session.actor.orgId, engineId);
        if (engine === null) {
            return { kind: 'problem', status: 404, code: 'not-found' };
        }
        return { kind: 'ok', body: { engine: engineView(await readEngineOverview(deps, engine)) } };
    });
}
