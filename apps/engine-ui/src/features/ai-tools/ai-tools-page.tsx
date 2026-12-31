import { KNOWN_CAPABILITIES, HarnessInstanceName } from '@ptbk/engine-api';
import type { AiToolAuthMethod, ReadAiTool, ReadManagedAiTool, ManageAiToolBody } from '@ptbk/engine-api';
import {
    ActionMenu,
    Button,
    ConfirmDialog,
    Dialog,
    Input,
    Select,
    EmptyState,
    RelativeTime,
    Section,
    Skeleton,
    StatusPill,
    useToast,
} from '@ptbk/ui';
import type { MenuEntry } from '@ptbk/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Bot, KeyRound, LogIn, LogOut, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';

import { unwrap } from '../../app/api-errors';
import { availabilityLabel, AvailabilityRecheckTime } from '../../app/harness-availability';
import { useEngineApi } from '../../app/engine-api-context';
import { useStepUpAwareMutation } from '../../app/mutations';
import { OriginalDiagnostic } from '../../app/original-diagnostic';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { getLocale } from '../../paraglide/runtime';
import { MetaDot } from '../security/security-parts';
import { Crumb, Page } from '../shell/page';
import { HarnessToolSignInDialog } from './ai-tool-sign-in-dialog';
import { authLabel, problemLabel, statusLabel, statusTone } from './ai-tool-labels';
import { HARNESS_TOOLS_MANAGE, harnessToolKeys, useHarnessTools } from './ai-tools-queries';
import { HarnessUsagePanel } from './harness-usage';

const REQUEST_TIMEOUT_MS = 30_000;

interface SigningIn {
    readonly tool: ReadAiTool;
    readonly method: AiToolAuthMethod;
}

/** The method the owner most likely wants: the account sign-in the tool had, else the first the engine offers. */
function preferredMethod(tool: ReadAiTool): AiToolAuthMethod | null {
    const offered = tool.signInMethods.filter((method) => method !== 'unknown');
    const current = tool.auth?.method;
    if (current !== undefined && current !== 'unknown' && offered.includes(current)) return current;
    return offered[0] ?? null;
}

// These repeat the structured problem label and add no diagnostic information.
const GENERIC_PROBLEMS = new Set([
    'This tool is not installed on the engine host.',
    'This project is signed out.',
    'The provider check failed.',
]);

function ToolProblem({
    problem,
    danger,
}: {
    readonly problem: NonNullable<ReadAiTool['problem']>;
    readonly danger: boolean;
}) {
    const english = getLocale() === 'en';
    return (
        <div className="text-sm [overflow-wrap:anywhere]">
            <p>
                <span className={danger ? 'text-danger' : undefined}>{problemLabel(problem.code)}</span>
                {english ? <span className="text-text-muted"> {problem.message}</span> : null}
            </p>
            {english || GENERIC_PROBLEMS.has(problem.message) ? null : <OriginalDiagnostic text={problem.message} />}
        </div>
    );
}

function ToolRow({
    tool,
    manages,
    checking,
    onCheck,
    onSignIn,
    onSignOut,
    extraMenu = [],
    instanceName,
    usageRevision,
}: {
    readonly tool: ReadAiTool;
    readonly manages: boolean;
    readonly checking: boolean;
    readonly onCheck: () => void;
    readonly onSignIn: (method: AiToolAuthMethod) => void;
    readonly onSignOut: () => void;
    readonly extraMenu?: readonly MenuEntry[];
    readonly instanceName?: string;
    readonly usageRevision?: string;
}) {
    const installed = tool.status !== 'not-installed';
    const preferred = preferredMethod(tool);
    const auth = authLabel(tool.auth);
    // Sign-in and installation requirements stay actionable; availability describes an existing configured tool.
    const availability = tool.status === 'error' ? tool.availability : undefined;
    const menu: MenuEntry[] = [];
    if (manages && installed) {
        for (const method of tool.signInMethods) {
            if (method === 'unknown') continue;
            menu.push({
                kind: 'item',
                id: `sign-in-${method}`,
                label: method === 'api-key' ? m.ai_tools_use_api_key() : m.ai_tools_sign_in_account(),
                icon: method === 'api-key' ? <KeyRound aria-hidden /> : <LogIn aria-hidden />,
                onSelect: () => {
                    onSignIn(method);
                },
            });
        }
        if (tool.auth !== null) {
            if (menu.length > 0) menu.push({ kind: 'separator', id: 'separator' });
            menu.push({
                kind: 'item',
                id: 'sign-out',
                label: m.ai_tools_sign_out(),
                icon: <LogOut aria-hidden />,
                tone: 'danger',
                onSelect: onSignOut,
            });
        }
    }
    menu.push(...extraMenu);
    return (
        <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
            <div className="flex min-w-0 flex-1 items-start gap-3">
                <span
                    aria-hidden
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-neutral-soft text-text-muted [&>svg]:size-4"
                >
                    <Bot />
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        {/* Tool names and the engine's messages are text nodes only. */}
                        <span className="text-sm font-medium">{tool.name}</span>
                        <StatusPill
                            tone={
                                tool.checking
                                    ? 'live'
                                    : availability !== undefined
                                      ? 'warning'
                                      : statusTone(tool.status)
                            }
                        >
                            {tool.checking
                                ? m.ai_tools_checking()
                                : availability !== undefined
                                  ? availabilityLabel(availability.kind)
                                  : statusLabel(tool.status)}
                        </StatusPill>
                    </span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-text-muted tabular-nums">
                        {instanceName === undefined ? null : <span>{instanceName}</span>}
                        {auth === null ? null : <span>{auth}</span>}
                        {installed ? (
                            <>
                                {auth === null ? null : <MetaDot />}
                                {tool.checkedAt === null ? (
                                    <span>{m.ai_tools_never_checked()}</span>
                                ) : (
                                    <span>
                                        {m.ai_tools_checked()} <RelativeTime value={new Date(tool.checkedAt)} />
                                    </span>
                                )}
                            </>
                        ) : null}
                    </span>
                    {availability === undefined ? (
                        tool.problem === null ? null : (
                            <ToolProblem problem={tool.problem} danger={tool.status === 'needs-sign-in'} />
                        )
                    ) : (
                        <>
                            <p className="text-xs text-text-muted">
                                {availability.kind === 'budget'
                                    ? m.harness_availability_budget_help()
                                    : m.ai_tools_availability_help()}
                            </p>
                            <AvailabilityRecheckTime at={availability.recheckAt} />
                            {tool.problem === null ? null : <OriginalDiagnostic text={tool.problem.message} />}
                        </>
                    )}
                    <HarnessUsagePanel tool={tool} revision={usageRevision} />
                </div>
            </div>
            {installed || menu.length > 0 ? (
                <div className="flex shrink-0 items-center gap-1 ps-11 sm:ps-0">
                    {manages && tool.status === 'needs-sign-in' && preferred !== null ? (
                        <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                                onSignIn(preferred);
                            }}
                        >
                            {m.ai_tools_sign_in_again()}
                        </Button>
                    ) : null}
                    {installed && tool.status !== 'disabled' ? (
                        <Button size="sm" variant="ghost" loading={checking || tool.checking} onClick={onCheck}>
                            {m.ai_tools_check_now()}
                        </Button>
                    ) : null}
                    {menu.length === 0 ? null : (
                        <ActionMenu
                            label={m.ai_tools_actions_for({ name: tool.name })}
                            variant="ghost"
                            size="sm"
                            items={menu}
                        />
                    )}
                </div>
            ) : null}
        </li>
    );
}

/** Catalog rows never diagnose or check a tool: an owner explicitly chooses to set it up. */
function CatalogToolRow({
    tool,
    onSignIn,
}: {
    readonly tool: ReadAiTool;
    readonly onSignIn: (method: AiToolAuthMethod) => void;
}) {
    const method = preferredMethod(tool);
    return (
        <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
            <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                    aria-hidden
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-neutral-soft text-text-muted [&>svg]:size-4"
                >
                    <Bot />
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-medium">{tool.name}</span>
                    <StatusPill tone="neutral">{statusLabel(tool.status)}</StatusPill>
                </span>
            </div>
            {method === null ? (
                <span className="text-xs text-text-muted ps-11 sm:ps-0">{m.ai_tools_setup_on_host()}</span>
            ) : (
                <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                        onSignIn(method);
                    }}
                >
                    {m.ai_tools_setup()}
                </Button>
            )}
        </li>
    );
}

/**
 * The AI tools the project's agents work with: whether each one can work right now, how it signs in, and the owner's
 * way to sign it in again from the browser. `?signIn=<tool>` opens that tool's sign-in, e.g. from a failed chat reply.
 */
function LegacyHarnessesPage() {
    const engineApi = useEngineApi();
    const queryClient = useQueryClient();
    const toast = useToast();
    const tools = useHarnessTools();
    const manages = useAllows(HARNESS_TOOLS_MANAGE);
    const search = useSearch({ from: '/settings_/ai-tools' });
    const navigate = useNavigate({ from: '/settings/ai-tools' });
    const [signingIn, setSigningIn] = useState<SigningIn | null>(null);
    const [signingOut, setSigningOut] = useState<ReadAiTool | null>(null);
    const [showCatalog, setShowCatalog] = useState(false);
    const availableItems = tools.data?.availableItems ?? [];

    // A link that asks for one tool's sign-in opens it once the list is in, then drops the request from the URL so a
    // reload does not start another sign-in.
    const [answered, setAnswered] = useState<string | undefined>(undefined);
    if (search.signIn !== undefined && tools.data !== undefined && search.signIn !== answered) {
        setAnswered(search.signIn);
        const asked = tools.data.items.find(({ id }) => id === search.signIn);
        if (asked !== undefined && manages && asked.status !== 'not-installed') {
            const method = preferredMethod(asked);
            if (method !== null) setSigningIn({ tool: asked, method });
        }
    } else if (search.signIn === undefined && answered !== undefined) {
        setAnswered(undefined);
    }
    useEffect(() => {
        if (answered !== undefined) void navigate({ search: {}, replace: true });
    }, [answered, navigate]);

    const check = useStepUpAwareMutation({
        mutationFn: async (tool: ReadAiTool) =>
            unwrap(await engineApi.aiTools.check(tool.id, AbortSignal.timeout(REQUEST_TIMEOUT_MS))),
        invalidates: [harnessToolKeys.list()],
        errorMessage: (_, tool) => m.ai_tools_check_failed({ name: tool.name }),
        // A check still running reports through the list; one that finds a problem is a warning, never a success.
        onSuccess: (checked) => {
            if (checked.checking) return;
            if (checked.status === 'signed-in') {
                toast.show({ tone: 'success', title: m.ai_tools_check_passed({ name: checked.name }) });
            } else {
                toast.show({ tone: 'warning', title: m.ai_tools_check_problem({ name: checked.name }) });
            }
        },
    });
    const signOut = useStepUpAwareMutation({
        mutationFn: async (tool: ReadAiTool) =>
            unwrap(await engineApi.aiTools.signOut(tool.id, AbortSignal.timeout(REQUEST_TIMEOUT_MS))),
        invalidates: [harnessToolKeys.list()],
        successMessage: (_, tool) => m.ai_tools_signed_out({ name: tool.name }),
        errorMessage: (_, tool) => m.ai_tools_sign_out_failed({ name: tool.name }),
        onSuccess: () => {
            setSigningOut(null);
        },
    });

    return (
        <Page
            title={m.ai_tools_title()}
            description={m.ai_tools_intro()}
            width="reading"
            breadcrumbs={[
                <Crumb key="settings" to="/settings">
                    {m.settings_title()}
                </Crumb>,
            ]}
        >
            <Section title={m.ai_tools_section()} divided={false}>
                {tools.data === undefined ? (
                    tools.isError ? (
                        <EmptyState variant="inline" headingLevel={3} icon={<Bot />} title={m.ai_tools_load_failed()} />
                    ) : (
                        <Skeleton shape="block" className="h-32 w-full" />
                    )
                ) : tools.data.items.length === 0 ? (
                    <EmptyState variant="inline" headingLevel={3} icon={<Bot />} title={m.ai_tools_empty()} />
                ) : (
                    <ul className="flex flex-col divide-y divide-hairline">
                        {tools.data.items.map((tool) => (
                            <ToolRow
                                key={tool.id}
                                tool={tool}
                                manages={manages}
                                checking={check.isPending && check.variables.id === tool.id}
                                onCheck={() => {
                                    check.mutate(tool);
                                }}
                                onSignIn={(method) => {
                                    setSigningIn({ tool, method });
                                }}
                                onSignOut={() => {
                                    setSigningOut(tool);
                                }}
                            />
                        ))}
                    </ul>
                )}
            </Section>
            {manages && availableItems.length > 0 ? (
                <div className="flex flex-col gap-2">
                    <Button
                        className="w-fit"
                        size="sm"
                        variant="secondary"
                        aria-expanded={showCatalog}
                        onClick={() => {
                            setShowCatalog((shown) => !shown);
                        }}
                    >
                        <Plus aria-hidden />
                        {m.ai_tools_add()}
                    </Button>
                    {showCatalog ? (
                        <ul aria-label={m.ai_tools_available()} className="flex flex-col divide-y divide-hairline">
                            {availableItems.map((tool) => (
                                <CatalogToolRow
                                    key={tool.id}
                                    tool={tool}
                                    onSignIn={(method) => {
                                        setSigningIn({ tool, method });
                                    }}
                                />
                            ))}
                        </ul>
                    ) : null}
                </div>
            ) : null}
            <p className="text-xs text-text-muted">{m.ai_tools_trust()}</p>
            {signingIn === null ? null : (
                <HarnessToolSignInDialog
                    tool={signingIn.tool}
                    method={signingIn.method}
                    onClose={() => {
                        setSigningIn(null);
                        void queryClient.invalidateQueries({ queryKey: harnessToolKeys.list() });
                    }}
                />
            )}
            <ConfirmDialog
                open={signingOut !== null}
                onClose={() => {
                    setSigningOut(null);
                }}
                onConfirm={() => {
                    if (signingOut !== null) signOut.mutate(signingOut);
                }}
                title={m.ai_tools_sign_out_title({ name: signingOut?.name ?? '' })}
                description={m.ai_tools_sign_out_body({ name: signingOut?.name ?? '' })}
                confirmLabel={m.ai_tools_sign_out()}
                tone="danger"
                loading={signOut.isPending}
            />
        </Page>
    );
}

/** Owners of newer engines edit the named instances; older engines keep the original screen and sign-in paths. */
export function HarnessesPage() {
    const management = useAllows({ capability: KNOWN_CAPABILITIES.aiToolManagement, permission: 'ai-tools.read' });
    return management ? <ManagedHarnessesPage /> : <LegacyHarnessesPage />;
}

type ExistingManagement = Exclude<ManageAiToolBody, { action: 'add' }>;

function ManagedHarnessesPage() {
    const engineApi = useEngineApi();
    const client = useQueryClient();
    const manages = useAllows(HARNESS_TOOLS_MANAGE);
    const search = useSearch({ from: '/settings_/ai-tools' });
    const navigate = useNavigate({ from: '/settings/ai-tools' });
    const inventory = useQuery({
        queryKey: [...harnessToolKeys.all, 'inventory'],
        queryFn: async ({ signal }) => unwrap(await engineApi.aiTools.inventory(signal)),
        refetchInterval: (query) => (query.state.data?.items.some(({ tool }) => tool.checking) ? 2000 : false),
    });
    const [signingIn, setSigningIn] = useState<SigningIn | null>(null);
    const [signingOut, setSigningOut] = useState<ReadAiTool | null>(null);
    const [editor, setEditor] = useState<'add' | ReadManagedAiTool | null>(null);
    const [name, setName] = useState('');
    const [variant, setVariant] = useState('');
    const [confirmation, setConfirmation] = useState<{
        body: ExistingManagement;
        title: string;
        message: string;
    } | null>(null);
    const [handled, setHandled] = useState<string>();
    const items = inventory.data?.items ?? [];
    const catalog = inventory.data?.catalog ?? [];
    if (manages && search.signIn !== undefined && inventory.data !== undefined && handled !== search.signIn) {
        const id = search.signIn;
        const alias = id === 'codex' ? 'openai-codex' : id === 'gemini-cli' ? 'gemini' : id;
        const found =
            inventory.data.items.find(({ tool }) => tool.id === id) ??
            inventory.data.items.find(
                (item) => item.variant === alias && item.enabled && item.tool.status === 'needs-sign-in',
            );
        const method = found ? preferredMethod(found.tool) : null;
        if (found && method) setSigningIn({ tool: found.tool, method });
        setHandled(id);
    } else if (search.signIn === undefined && handled !== undefined) {
        setHandled(undefined);
    }
    useEffect(() => {
        if (handled !== undefined) void navigate({ search: {}, replace: true });
    }, [handled, navigate]);

    const mutation = useStepUpAwareMutation({
        mutationFn: async (body: ManageAiToolBody) =>
            unwrap(await engineApi.aiTools.manage(body, AbortSignal.timeout(660000))),
        invalidates: [harnessToolKeys.all],
        errorMessage: () => m.ai_tools_management_failed(),
        onSuccess: (result, body) => {
            if (result.status === 'needs-confirmation' && body.action !== 'add') {
                const requirement = result.requirements.find((entry) =>
                    entry.kind === 'in-use' ? !body.finishCurrent : !body.confirmLast,
                );
                if (requirement === undefined) return;
                setConfirmation({
                    title: requirement.kind === 'in-use' ? m.ai_tools_in_use_title() : m.ai_tools_last_title(),
                    message: requirement.kind === 'in-use' ? m.ai_tools_in_use_body() : m.ai_tools_last_body(),
                    body: {
                        ...body,
                        ...(requirement.kind === 'in-use' ? { finishCurrent: true } : { confirmLast: true }),
                    },
                });
                return;
            }
            if (result.status !== 'applied') return;
            client.setQueryData([...harnessToolKeys.all, 'inventory'], result.inventory);
            setEditor(null);
            setConfirmation(null);
            if (body.action === 'add') {
                const created = result.inventory.items.find((item) => item.instanceName === body.name);
                const method = created ? preferredMethod(created.tool) : null;
                if (created && method) setSigningIn({ tool: created.tool, method });
            }
        },
    });
    const check = useStepUpAwareMutation({
        mutationFn: async (tool: ReadAiTool) =>
            unwrap(await engineApi.aiTools.check(tool.id, AbortSignal.timeout(REQUEST_TIMEOUT_MS))),
        invalidates: [harnessToolKeys.all],
        errorMessage: (_, tool) => m.ai_tools_check_failed({ name: tool.name }),
    });
    const signOut = useStepUpAwareMutation({
        mutationFn: async (tool: ReadAiTool) =>
            unwrap(await engineApi.aiTools.signOut(tool.id, AbortSignal.timeout(REQUEST_TIMEOUT_MS))),
        invalidates: [harnessToolKeys.all],
        errorMessage: (_, tool) => m.ai_tools_sign_out_failed({ name: tool.name }),
        onSuccess: () => {
            setSigningOut(null);
        },
    });
    const suggestName = (id: string) => {
        let candidate = id.toLowerCase().replace(/_/g, '-');
        for (let suffix = 2; items.some((item) => item.instanceName === candidate); suffix++)
            candidate = id.toLowerCase().replace(/_/g, '-') + '-' + String(suffix);
        return candidate;
    };
    const closeEditor = () => {
        if (!mutation.isPending) setEditor(null);
    };
    const base = (item: ReadManagedAiTool) => ({
        id: item.tool.id,
        revision: item.revision,
        confirmLast: false,
        finishCurrent: false,
    });
    return (
        <Page
            title={m.ai_tools_title()}
            description={m.ai_tools_intro()}
            width="reading"
            breadcrumbs={[
                <Crumb key="settings" to="/settings">
                    {m.settings_title()}
                </Crumb>,
            ]}
        >
            <Section title={m.ai_tools_section()} divided={false}>
                {inventory.data === undefined ? (
                    inventory.isError ? (
                        <EmptyState variant="inline" headingLevel={3} icon={<Bot />} title={m.ai_tools_load_failed()} />
                    ) : (
                        <Skeleton shape="block" className="h-32 w-full" />
                    )
                ) : items.length === 0 ? (
                    <EmptyState variant="inline" headingLevel={3} icon={<Bot />} title={m.ai_tools_empty()} />
                ) : (
                    <ul className="flex flex-col divide-y divide-hairline">
                        {items.map((item, index) => {
                            const menu: MenuEntry[] = manages
                                ? [
                                      {
                                          kind: 'item',
                                          id: 'rename',
                                          label: m.ai_tools_rename(),
                                          onSelect: () => {
                                              setName(item.instanceName);
                                              setEditor(item);
                                          },
                                      },
                                      ...(index > 0
                                          ? [
                                                {
                                                    kind: 'item' as const,
                                                    id: 'up',
                                                    label: m.ai_tools_move_up(),
                                                    onSelect: () => {
                                                        mutation.mutate({
                                                            ...base(item),
                                                            action: 'move',
                                                            direction: 'up',
                                                        });
                                                    },
                                                },
                                            ]
                                          : []),
                                      ...(index < items.length - 1
                                          ? [
                                                {
                                                    kind: 'item' as const,
                                                    id: 'down',
                                                    label: m.ai_tools_move_down(),
                                                    onSelect: () => {
                                                        mutation.mutate({
                                                            ...base(item),
                                                            action: 'move',
                                                            direction: 'down',
                                                        });
                                                    },
                                                },
                                            ]
                                          : []),
                                      {
                                          kind: 'item',
                                          id: 'toggle',
                                          label: item.enabled ? m.ai_tools_disable() : m.ai_tools_enable(),
                                          onSelect: () => {
                                              mutation.mutate({
                                                  ...base(item),
                                                  action: item.enabled ? 'disable' : 'enable',
                                              });
                                          },
                                      },
                                      {
                                          kind: 'item',
                                          id: 'remove',
                                          tone: 'danger',
                                          label: m.ai_tools_remove(),
                                          onSelect: () => {
                                              setConfirmation({
                                                  body: { ...base(item), action: 'remove' },
                                                  title: m.ai_tools_remove_title({ name: item.instanceName }),
                                                  message: m.ai_tools_remove_body(),
                                              });
                                          },
                                      },
                                  ]
                                : [];
                            return (
                                <ToolRow
                                    key={item.tool.id}
                                    tool={item.tool}
                                    instanceName={item.instanceName}
                                    usageRevision={item.revision}
                                    manages={manages}
                                    extraMenu={menu}
                                    checking={check.isPending && check.variables.id === item.tool.id}
                                    onCheck={() => {
                                        check.mutate(item.tool);
                                    }}
                                    onSignIn={(method) => {
                                        setSigningIn({ tool: item.tool, method });
                                    }}
                                    onSignOut={() => {
                                        setSigningOut(item.tool);
                                    }}
                                />
                            );
                        })}
                    </ul>
                )}
            </Section>
            {manages && inventory.data !== undefined ? (
                <Button
                    className="w-fit"
                    size="sm"
                    variant="secondary"
                    disabled={mutation.isPending}
                    onClick={() => {
                        const first = catalog.find((item) => item.installed || item.canInstall);
                        setVariant(first?.variant ?? '');
                        setName(first ? suggestName(first.variant) : '');
                        setEditor('add');
                    }}
                >
                    <Plus aria-hidden />
                    {m.ai_tools_add()}
                </Button>
            ) : null}
            <p className="text-xs text-text-muted">{m.ai_tools_trust()}</p>
            {editor !== null ? (
                <Dialog
                    open
                    onClose={closeEditor}
                    title={editor === 'add' ? m.ai_tools_add() : m.ai_tools_rename()}
                    footer={
                        <Button
                            loading={mutation.isPending}
                            disabled={!HarnessInstanceName.safeParse(name).success || (editor === 'add' && !variant)}
                            onClick={() => {
                                if (editor === 'add') mutation.mutate({ action: 'add', variant, name });
                                else mutation.mutate({ ...base(editor), action: 'rename', name });
                            }}
                        >
                            {editor === 'add' ? m.ai_tools_add() : m.ai_tools_save_name()}
                        </Button>
                    }
                >
                    <div className="flex flex-col gap-3">
                        {editor === 'add' ? (
                            <label className="flex flex-col gap-1">
                                {m.ai_tools_provider()}
                                <Select
                                    value={variant}
                                    disabled={mutation.isPending}
                                    onChange={(event) => {
                                        setVariant(event.target.value);
                                        setName(suggestName(event.target.value));
                                    }}
                                >
                                    {catalog.map((entry) => (
                                        <option
                                            key={entry.variant}
                                            value={entry.variant}
                                            disabled={!entry.installed && !entry.canInstall}
                                        >
                                            {entry.name}
                                            {entry.installed ? '' : ' — ' + m.ai_tools_install()}
                                        </option>
                                    ))}
                                </Select>
                            </label>
                        ) : null}
                        <label className="flex flex-col gap-1">
                            {m.ai_tools_instance_name()}
                            <Input
                                value={name}
                                disabled={mutation.isPending}
                                onChange={(event) => {
                                    setName(event.target.value);
                                }}
                                maxLength={64}
                            />
                        </label>
                        {editor === 'add' ? (
                            <p className="text-xs text-text-muted">{m.ai_tools_install_help()}</p>
                        ) : null}
                    </div>
                </Dialog>
            ) : null}
            {confirmation !== null ? (
                <ConfirmDialog
                    open
                    onClose={() => {
                        setConfirmation(null);
                    }}
                    onConfirm={() => {
                        mutation.mutate(confirmation.body);
                    }}
                    title={confirmation.title}
                    description={confirmation.message}
                    confirmLabel={m.ai_tools_confirm_change()}
                    tone="danger"
                    loading={mutation.isPending}
                />
            ) : null}
            {signingIn !== null ? (
                <HarnessToolSignInDialog
                    tool={signingIn.tool}
                    method={signingIn.method}
                    onClose={() => {
                        setSigningIn(null);
                        void client.invalidateQueries({ queryKey: harnessToolKeys.all });
                    }}
                />
            ) : null}
            {signingOut !== null ? (
                <ConfirmDialog
                    open
                    onClose={() => {
                        setSigningOut(null);
                    }}
                    onConfirm={() => {
                        signOut.mutate(signingOut);
                    }}
                    title={m.ai_tools_sign_out_title({ name: signingOut.name })}
                    description={m.ai_tools_sign_out_body({ name: signingOut.name })}
                    confirmLabel={m.ai_tools_sign_out()}
                    tone="danger"
                    loading={signOut.isPending}
                />
            ) : null}
        </Page>
    );
}
