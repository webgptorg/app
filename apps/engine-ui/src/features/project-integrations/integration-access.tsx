import type { ProjectIntegration, ProjectIntegrations } from '@ptbk/engine-api';
import {
    Button,
    ConfirmDialog,
    Dialog,
    ExternalLink,
    Field,
    Input,
    Section,
    Select,
    SensitiveInput,
    useSensitiveInput,
} from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { useEngineApi } from '../../app/engine-api-context';
import { ButtonLink } from '../../app/link';
import { m } from '../../paraglide/messages';
import { projectIntegrationsQuery, useProjectIntegrations } from './project-integrations-queries';
import { sourceInput, useProjectAction } from './use-project-action';
import { Destination } from './source-details';

type Credential = ProjectIntegrations['credentials'][number];

function accessLabel(kind: Credential['kind']) {
    switch (kind) {
        case 'api-key':
            return m.sources_api_key();
        case 'bearer':
            return m.sources_bearer();
        case 'oauth':
            return m.sources_oauth();
    }
}

export function acceptsAccess(item: ProjectIntegration) {
    if (item.kind === 'skill') return /^https?:\/\//i.test(item.url ?? '');
    return item.kind !== 'stdio' || !!item.envKey;
}

export function AccessDialog({ item, onClose }: { readonly item: ProjectIntegration; readonly onClose: () => void }) {
    const action = useProjectAction();
    const [kind, setKind] = useState<Credential['kind']>(item.kind === 'stdio' ? 'api-key' : 'bearer');
    const [header, setHeader] = useState('X-API-Key');
    const [clientId, setClientId] = useState('');
    const [authorizationUrl, setAuthorizationUrl] = useState<string>();
    const [previousUpdate, setPreviousUpdate] = useState<string>();
    // A provider opened on the same host as the engine may finish through the loopback listener.
    const connected = useQuery({
        ...projectIntegrationsQuery(useEngineApi()),
        enabled: !!authorizationUrl,
        refetchInterval: authorizationUrl ? 3000 : false,
    }).data?.credentials.find((credential) => credential.name === (item.credential ?? item.name));
    const [empty, setEmpty] = useState(true);
    const secret = useSensitiveInput();
    const oauth = kind === 'oauth';
    const customHeader = kind === 'api-key' && item.kind !== 'stdio';
    const invalidHeader = customHeader && !/^[A-Za-z0-9-]+$/.test(header);
    function save() {
        const target = { name: item.name, item: sourceInput(item) };
        if (kind === 'oauth' && !authorizationUrl) {
            setPreviousUpdate(connected?.updatedAt);
            action.run({ op: 'oauth', ...target, clientId: clientId.trim() || undefined }, (result) => {
                setAuthorizationUrl(result.authorizationUrl);
            });
            return;
        }
        if (invalidHeader) return;
        const value = secret.read();
        if (!value) return;
        secret.clear();
        setEmpty(true);
        if (kind === 'oauth') {
            action.run({ op: 'oauth-finish', callbackUrl: value.trim() }, onClose);
        } else {
            action.run({ op: 'credential', ...target, kind, value, ...(customHeader ? { header } : {}) }, onClose);
        }
    }
    if (authorizationUrl && connected?.kind === 'oauth' && connected.updatedAt !== previousUpdate) {
        return (
            <Dialog
                open
                title={m.sources_credential_title({ name: item.name })}
                onClose={onClose}
                footer={<Button onClick={onClose}>{m.ui_close()}</Button>}
            >
                <p role="status">{m.sources_saved()}</p>
            </Dialog>
        );
    }
    return (
        <Dialog
            open
            title={m.sources_credential_title({ name: item.name })}
            onClose={onClose}
            description={m.sources_credential_help()}
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        {m.integration_cancel()}
                    </Button>
                    <Button
                        variant="primary"
                        loading={action.pending}
                        disabled={invalidHeader || ((!oauth || !!authorizationUrl) && empty)}
                        onClick={save}
                    >
                        {oauth
                            ? authorizationUrl
                                ? m.sources_oauth_finish()
                                : m.sources_oauth_start()
                            : m.integration_save()}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-4">
                <Destination item={item} />
                {authorizationUrl ? (
                    <>
                        <p className="text-sm">{m.sources_oauth_help()}</p>
                        <ExternalLink href={authorizationUrl}>{m.sources_oauth_continue()}</ExternalLink>
                    </>
                ) : item.kind === 'stdio' ? null : (
                    <Field label={m.sources_cred_type()}>
                        {(control) => (
                            <Select
                                {...control}
                                value={kind}
                                disabled={action.pending}
                                onChange={(event) => {
                                    const next = event.target.value;
                                    if (next === 'api-key' || next === 'bearer' || next === 'oauth') {
                                        setEmpty(true);
                                        setKind(next);
                                    }
                                }}
                            >
                                <option value="bearer">{m.sources_bearer()}</option>
                                <option value="api-key">{m.sources_api_key()}</option>
                                {URL.parse(item.url ?? '')?.protocol === 'https:' ? (
                                    <option value="oauth">{m.sources_oauth()}</option>
                                ) : null}
                            </Select>
                        )}
                    </Field>
                )}
                {customHeader ? (
                    <Field label={m.sources_header()} required error={invalidHeader ? m.sources_invalid() : undefined}>
                        {(control) => (
                            <Input
                                {...control}
                                value={header}
                                maxLength={128}
                                spellCheck={false}
                                onChange={(event) => {
                                    setHeader(event.target.value);
                                }}
                            />
                        )}
                    </Field>
                ) : null}
                {oauth && !authorizationUrl ? (
                    <Field label={m.sources_oauth_client_id()}>
                        {(control) => (
                            <Input
                                {...control}
                                value={clientId}
                                maxLength={1024}
                                onChange={(event) => {
                                    setClientId(event.target.value);
                                }}
                            />
                        )}
                    </Field>
                ) : (
                    <Field key={kind} label={oauth ? m.sources_oauth_return() : accessLabel(kind)} required>
                        {(control) => (
                            <SensitiveInput
                                {...control}
                                handle={secret}
                                maxLength={oauth ? 8192 : 65536}
                                onInput={(event) => {
                                    setEmpty(!event.currentTarget.value);
                                }}
                            />
                        )}
                    </Field>
                )}
            </div>
        </Dialog>
    );
}

/** Independent of saved browser logins. A detached credential can still be removed after deleting a source. */
export function IntegrationAccess() {
    const { data, isError } = useProjectIntegrations();
    const [target, setTarget] = useState<ProjectIntegration>();
    const [removing, setRemoving] = useState<string>();
    const action = useProjectAction();
    if (!data) return isError ? <p role="alert">{m.sources_load_error()}</p> : null;
    const entries = data.items.filter(acceptsAccess);
    const detached = data.credentials.filter(
        (key) => !entries.some((item) => (item.credential ?? item.name) === key.name),
    );
    return (
        <Section
            divided
            title={m.sources_credentials()}
            count={data.credentials.length}
            description={m.sources_credentials_hint()}
        >
            <ul className="divide-y divide-border">
                {[
                    ...entries.map((item) => ({
                        name: item.name,
                        item,
                        credential: data.credentials.find((key) => key.name === (item.credential ?? item.name)),
                    })),
                    ...detached.map((credential) => ({ name: credential.name, credential, item: undefined })),
                ].map(({ name, item, credential }) => (
                    <li
                        key={item ? 'item:' + name : 'detached:' + name}
                        className="flex flex-wrap items-center gap-2 py-2"
                    >
                        <div className="mr-auto flex min-w-0 flex-col [overflow-wrap:anywhere]">
                            <strong>{name}</strong>
                            <span className="text-sm text-text-muted">
                                {credential ? accessLabel(credential.kind) : m.sources_no_credentials()}
                            </span>
                        </div>
                        {item ? (
                            <Button
                                size="sm"
                                onClick={() => {
                                    setTarget(item);
                                }}
                            >
                                {m.sources_credential()}
                            </Button>
                        ) : null}
                        {credential ? (
                            <Button
                                variant="danger-ghost"
                                size="sm"
                                onClick={() => {
                                    setRemoving(credential.name);
                                }}
                            >
                                {m.sources_forget()}
                            </Button>
                        ) : null}
                    </li>
                ))}
            </ul>
            <ButtonLink to="/settings/project-integrations" size="sm" className="w-fit">
                {m.sources_open()}
            </ButtonLink>
            {target ? (
                <AccessDialog
                    item={target}
                    onClose={() => {
                        setTarget(undefined);
                    }}
                />
            ) : null}
            {removing ? (
                <ConfirmDialog
                    open
                    onClose={() => {
                        setRemoving(undefined);
                    }}
                    title={m.sources_forget_title({ name: removing })}
                    description={m.sources_forget_hint()}
                    tone="danger"
                    confirmLabel={m.sources_forget()}
                    loading={action.pending}
                    onConfirm={() => {
                        action.run({ op: 'forget-credential', name: removing }, () => {
                            setRemoving(undefined);
                        });
                    }}
                />
            ) : null}
        </Section>
    );
}
