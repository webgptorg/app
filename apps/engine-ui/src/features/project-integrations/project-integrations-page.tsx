import type { ProjectIntegration, ProjectIntegrations } from '@ptbk/engine-api';
import { ActionMenu, Button, ConfirmDialog, Section, Skeleton } from '@ptbk/ui';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { ButtonLink } from '../../app/link';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { Page, Crumb } from '../shell/page';
import { walletFeature } from '../wallet/wallet-feature';
import { ImportDialog } from './import-dialog';
import { AccessDialog, acceptsAccess, IntegrationAccess } from './integration-access';
import { useProjectIntegrations } from './project-integrations-queries';
import { sourceInput, useProjectAction } from './use-project-action';
import { BookReferences, Destination, Discoveries, SourceStatus } from './source-details';
import { SourceEditor } from './source-editor';
import type { EditorTarget } from './source-editor';

type Notice = ProjectIntegrations['attention'][number];

function PendingDecisions({ entries }: { readonly entries: readonly Notice[] }) {
    const action = useProjectAction();
    const [choice, setChoice] = useState<{ entry: Notice; op: 'approve-script' | 'reject' }>();
    const decline = choice?.op === 'reject';
    if (!entries.length) return null;
    return (
        <Section title={m.sources_attention_title()} count={entries.length}>
            <ul className="divide-y divide-border">
                {entries.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                            <strong>{entry.name}</strong>
                            <p className="whitespace-pre-wrap">{entry.message}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {entry.id.startsWith('script:') ? (
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        setChoice({ entry, op: 'approve-script' });
                                    }}
                                >
                                    {m.sources_approve_script()}
                                </Button>
                            ) : null}
                            {['script:', 'setup:', 'ic_'].some((prefix) => entry.id.startsWith(prefix)) ? (
                                <Button
                                    size="sm"
                                    variant="danger-ghost"
                                    onClick={() => {
                                        setChoice({ entry, op: 'reject' });
                                    }}
                                >
                                    {m.wallet_reject()}
                                </Button>
                            ) : null}
                        </div>
                    </li>
                ))}
            </ul>
            {choice ? (
                <ConfirmDialog
                    open
                    onClose={() => {
                        setChoice(undefined);
                    }}
                    title={decline ? m.wallet_reject() : m.sources_approve_title({ name: choice.entry.name })}
                    description={decline ? m.wallet_reject_hint() : m.sources_script_hint()}
                    confirmLabel={decline ? m.wallet_reject() : m.sources_approve_script()}
                    tone={decline ? 'danger' : 'primary'}
                    loading={action.pending}
                    onConfirm={() => {
                        action.run({ op: choice.op, id: choice.entry.id }, () => {
                            setChoice(undefined);
                        });
                    }}
                >
                    <div className="flex flex-col gap-2 [overflow-wrap:anywhere]">
                        {decline ? <strong>{choice.entry.name}</strong> : null}
                        <code className="whitespace-pre-wrap">{choice.entry.message}</code>
                    </div>
                </ConfirmDialog>
            ) : null}
        </Section>
    );
}

interface Choice {
    readonly op: 'approve' | 'remove' | 'access';
    readonly item: ProjectIntegration;
}

function SourceGroup({
    skill,
    items,
    onEdit,
}: {
    readonly skill: boolean;
    readonly items: readonly ProjectIntegration[];
    readonly onEdit: (target: EditorTarget) => void;
}) {
    const action = useProjectAction();
    const [choice, setChoice] = useState<Choice>();
    const close = () => {
        setChoice(undefined);
    };
    return (
        <Section
            title={skill ? m.sources_skills() : m.sources_servers()}
            count={items.length}
            divided={skill}
            actions={
                <Button
                    size="sm"
                    onClick={() => {
                        onEdit({
                            editing: false,
                            initial: { kind: skill ? 'skill' : 'http', name: '', enabled: true },
                        });
                    }}
                >
                    <Plus aria-hidden />
                    {skill ? m.sources_add_skill() : m.sources_add_server()}
                </Button>
            }
        >
            {!items.length ? (
                <p className="text-sm text-text-muted">{skill ? m.sources_empty_skill() : m.sources_empty_mcp()}</p>
            ) : (
                <ul className="divide-y divide-border">
                    {items.map((item) => {
                        const name = item.name;
                        const approval = item.status === 'needs-approval';
                        return (
                            <li key={name} className="flex flex-col gap-2 py-4">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="font-semibold [overflow-wrap:anywhere]">{name}</h3>
                                    <SourceStatus status={item.status} />
                                    <div className="ml-auto flex flex-wrap items-center gap-1">
                                        {approval ? (
                                            <Button
                                                variant="primary"
                                                size="sm"
                                                disabled={action.pending}
                                                onClick={() => {
                                                    setChoice({ op: 'approve', item });
                                                }}
                                            >
                                                {m.sources_approve()}
                                            </Button>
                                        ) : null}
                                        {item.enabled && !approval ? (
                                            <Button
                                                size="sm"
                                                disabled={action.pending}
                                                onClick={() => {
                                                    action.run({ op: 'test', name });
                                                }}
                                            >
                                                {m.sources_test()}
                                            </Button>
                                        ) : null}
                                        {acceptsAccess(item) ? (
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                onClick={() => {
                                                    setChoice({ op: 'access', item });
                                                }}
                                            >
                                                {m.sources_credential()}
                                            </Button>
                                        ) : null}
                                        <ActionMenu
                                            size="sm"
                                            variant="ghost"
                                            label={m.sources_review_action({ name })}
                                            items={[
                                                {
                                                    kind: 'item',
                                                    id: 'edit',
                                                    label: m.integration_edit(),
                                                    onSelect: () => {
                                                        onEdit({ initial: sourceInput(item), editing: true });
                                                    },
                                                },
                                                {
                                                    kind: 'item',
                                                    id: 'enabled',
                                                    label: item.enabled
                                                        ? m.integration_disable()
                                                        : m.integration_enable(),
                                                    disabled: action.pending,
                                                    onSelect: () => {
                                                        action.run({ op: item.enabled ? 'disable' : 'enable', name });
                                                    },
                                                },
                                                {
                                                    kind: 'item',
                                                    id: 'remove',
                                                    tone: 'danger',
                                                    label: m.ai_tools_remove(),
                                                    onSelect: () => {
                                                        setChoice({ op: 'remove', item });
                                                    },
                                                },
                                            ]}
                                        />
                                    </div>
                                </div>
                                <Destination item={item} />
                                {item.kind === 'stdio' && !item.envKey ? (
                                    <p className="text-xs text-text-muted">{m.sources_access_variable()}</p>
                                ) : null}
                                <Discoveries item={item} />
                                {item.agents.length ? (
                                    <p className="text-sm text-text-muted [overflow-wrap:anywhere]">
                                        <strong>{m.sources_agents()}</strong> {item.agents.join(', ')}
                                    </p>
                                ) : null}
                                <BookReferences item={item} />
                            </li>
                        );
                    })}
                </ul>
            )}
            {choice?.op === 'access' ? <AccessDialog item={choice.item} onClose={close} /> : null}
            {choice?.op === 'approve' ? (
                <ConfirmDialog
                    open
                    onClose={close}
                    title={m.sources_approve_title({ name: choice.item.name })}
                    description={
                        choice.item.kind === 'stdio' ? m.sources_approve_command() : m.sources_approve_network()
                    }
                    tone="primary"
                    loading={action.pending}
                    confirmLabel={m.sources_approve()}
                    onConfirm={() => {
                        action.run({ op: 'approve', name: choice.item.name, item: sourceInput(choice.item) }, close);
                    }}
                >
                    <Destination item={choice.item} />
                </ConfirmDialog>
            ) : null}
            {choice?.op === 'remove' ? (
                <ConfirmDialog
                    open
                    onClose={close}
                    title={m.sources_remove_title({ name: choice.item.name })}
                    description={m.sources_remove_body()}
                    tone="danger"
                    loading={action.pending}
                    confirmLabel={m.ai_tools_remove()}
                    onConfirm={() => {
                        action.run({ op: 'remove', name: choice.item.name }, close);
                    }}
                />
            ) : null}
        </Section>
    );
}

export function ProjectIntegrationsPage() {
    const query = useProjectIntegrations();
    const { view } = useSearch({ from: '/settings_/project-integrations' });
    const navigate = useNavigate({ from: '/settings/project-integrations' });
    const [editor, setEditor] = useState<EditorTarget>();
    const wallet = useAllows(walletFeature.requires);
    const items = query.data?.items ?? [];
    const existing = items.map((item) => item.name);
    function showImport(open: boolean) {
        void navigate({ search: open ? { view: 'import' } : {}, replace: true });
    }
    return (
        <Page
            title={m.sources_title()}
            description={m.sources_intro()}
            width="reading"
            breadcrumbs={[
                <Crumb key="settings" to="/settings">
                    {m.settings_title()}
                </Crumb>,
            ]}
            actions={
                <div className="flex items-center gap-2">
                    {wallet ? (
                        <ButtonLink to="/wallet" size="sm" variant="ghost">
                            {m.nav_wallet()}
                        </ButtonLink>
                    ) : null}
                    <Button
                        size="sm"
                        variant="ghost"
                        aria-label={m.sources_refresh()}
                        loading={query.isFetching}
                        onClick={() => {
                            void query.refetch();
                        }}
                    >
                        <RefreshCw aria-hidden />
                    </Button>
                    <Button
                        size="sm"
                        disabled={!query.data}
                        onClick={() => {
                            showImport(true);
                        }}
                    >
                        {m.sources_import()}
                    </Button>
                </div>
            }
        >
            {query.isError ? <p role="alert">{m.sources_load_error()}</p> : null}
            {query.isPending ? <Skeleton shape="block" className="h-24 w-full" /> : null}
            {query.data ? (
                <>
                    <PendingDecisions entries={query.data.attention} />
                    <SourceGroup
                        skill={false}
                        items={items.filter((item) => item.kind !== 'skill')}
                        onEdit={setEditor}
                    />
                    <SourceGroup skill items={items.filter((item) => item.kind === 'skill')} onEdit={setEditor} />
                    {!wallet ? <IntegrationAccess /> : null}
                    {editor ? (
                        <SourceEditor
                            target={editor}
                            existing={existing}
                            onClose={() => {
                                setEditor(undefined);
                            }}
                        />
                    ) : view === 'import' ? (
                        <ImportDialog
                            existing={existing}
                            detected={query.data.imports}
                            onClose={() => {
                                showImport(false);
                            }}
                        />
                    ) : null}
                </>
            ) : null}
        </Page>
    );
}
