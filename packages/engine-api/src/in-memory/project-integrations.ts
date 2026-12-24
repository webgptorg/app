import { ProjectIntegrationInput } from '../capabilities/project-integrations';
import type { Handlers } from './kit';
import { fail, notFound, ok } from './kit';

/** Never launches a command, visits a URL, or keeps the supplied credential, callback or import bytes. */
export const PROJECT_INTEGRATION_HANDLERS: Pick<Handlers, 'getProjectIntegrations' | 'manageProjectIntegrations'> = {
    getProjectIntegrations: (_, ctx) => ok(ctx.state.projectIntegrations),
    manageProjectIntegrations: ({ body }, ctx) => {
        const view = ctx.state.projectIntegrations;
        const success = () => ok({ message: 'Saved.' });
        switch (body.op) {
            case 'save': {
                const approved = body.item.kind !== 'stdio' && !body.item.url?.startsWith('http:');
                view.items = view.items.filter((item) => item.name !== body.item.name);
                view.items.push({
                    ...body.item,
                    approved,
                    status: !body.item.enabled ? 'disabled' : approved ? 'unchecked' : 'needs-approval',
                    tools: [],
                    skills: [],
                    agents: [],
                });
                return success();
            }
            case 'dismiss':
                view.imports = [];
                return success();
            case 'preview':
                return ok({
                    message: 'Review the server.',
                    candidates: [{ name: 'example', kind: 'http', url: 'https://mcp.example.com', enabled: true }],
                });
            case 'approve-script':
            case 'reject':
                if (
                    !view.attention.some((entry) => entry.id === body.id) ||
                    (!body.id.startsWith('script:') &&
                        (body.op === 'approve-script' || !(body.id.startsWith('setup:') || body.id.startsWith('ic_'))))
                )
                    return notFound('integration');
                view.attention = view.attention.filter((entry) => entry.id !== body.id);
                return success();
            case 'forget-credential':
                view.credentials = view.credentials.filter((entry) => entry.name !== body.name);
                return success();
            case 'oauth-finish':
                return success();
            case 'remove':
            case 'approve':
            case 'test':
            case 'enable':
            case 'disable':
            case 'oauth':
            case 'credential': {
                const item = view.items.find((entry) => entry.name === body.name);
                if (!item) return notFound('integration');
                if (
                    'item' in body &&
                    JSON.stringify(ProjectIntegrationInput.strip().parse(item)) !== JSON.stringify(body.item)
                )
                    return fail('revision-conflict');
                if (body.op === 'remove') {
                    view.items = view.items.filter((entry) => entry !== item);
                } else if (body.op === 'credential') {
                    item.credential = body.name;
                    view.credentials = view.credentials.filter((entry) => entry.name !== body.name);
                    view.credentials.push({ name: body.name, kind: body.kind, updatedAt: ctx.now() });
                } else if (body.op === 'oauth') {
                    return ok({
                        message: 'Continue sign-in.',
                        authorizationUrl: 'https://login.example.com/authorize',
                    });
                } else if (body.op === 'test') {
                    if (!item.enabled || !item.approved) return fail('validation-failed');
                    item.status = 'ready';
                    if (item.kind === 'skill') item.skills = [item.name];
                    else item.tools = ['search'];
                } else {
                    if (body.op === 'approve') item.approved = true;
                    else item.enabled = body.op === 'enable';
                    item.status = !item.enabled ? 'disabled' : item.approved ? 'unchecked' : 'needs-approval';
                }
                return success();
            }
        }
    },
};
