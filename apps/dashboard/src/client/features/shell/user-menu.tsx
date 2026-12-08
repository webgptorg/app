import { FeedbackLauncher, Menu, Monogram, useToast } from '@ptbk/ui';
import type { MenuEntry } from '@ptbk/ui';
import { LogOut, MessageSquare } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';

import { m } from '../../../paraglide/messages';
import { configuredFeedbackEndpoint } from '../feedback/feedback-gate';
import { useSignOut } from '../session/end-session';
import { useSession } from '../session/use-session';
import { useThemeEntries } from './preference-entries';

// The dialog, its editor and the capture code load on first use, so they cost the shell nothing until then.
const DashboardFeedbackDialog = lazy(() =>
    import('../feedback/dashboard-feedback').then((module) => ({ default: module.DashboardFeedbackDialog })),
);

/**
 * The signed-in person's email, theme, feedback (where the build names a clientcare project) and sign-out; the
 * language has its own control in the header.
 */
export function UserMenu() {
    const session = useSession();
    const signOut = useSignOut();
    const toast = useToast();
    const feedbackEndpoint = configuredFeedbackEndpoint();
    const [feedbackOpen, setFeedbackOpen] = useState(false);
    const items: MenuEntry[] = [
        { kind: 'heading', id: 'account', label: session.user.email },
        { kind: 'separator', id: 'preferences-separator' },
        ...useThemeEntries(),
        ...(feedbackEndpoint === null
            ? []
            : [
                  { kind: 'separator' as const, id: 'feedback-separator' },
                  {
                      kind: 'item' as const,
                      id: 'feedback',
                      label: m.feedback_menu(),
                      icon: <MessageSquare aria-hidden />,
                      onSelect: () => {
                          setFeedbackOpen(true);
                      },
                  },
              ]),
        { kind: 'separator', id: 'sign-out-separator' },
        {
            kind: 'item',
            id: 'sign-out',
            label: m.sign_out(),
            icon: <LogOut aria-hidden />,
            onSelect: () => {
                void signOut().then((signedOut) => {
                    // The sign-in page looks the same as before signing in; on a shared machine, this confirms it.
                    toast.show(
                        signedOut
                            ? { tone: 'success', title: m.signed_out() }
                            : { tone: 'danger', title: m.sign_out_failed() },
                    );
                });
            },
        },
    ];
    return (
        <>
            <Menu
                label={m.user_menu()}
                align="end"
                items={items}
                trigger={(props) => (
                    <button
                        {...props}
                        type="button"
                        aria-label={m.user_menu_for({ email: session.user.email })}
                        className="flex cursor-pointer items-center rounded-pill p-1 hover:bg-hover motion-safe:transition-colors motion-safe:duration-(--motion-state)"
                    >
                        {/* The email is the menu's heading; beside the avatar it only truncated. */}
                        <Monogram name={session.user.email} />
                    </button>
                )}
            />
            {feedbackEndpoint === null || feedbackOpen ? null : (
                <FeedbackLauncher
                    label={m.feedback_launcher()}
                    className="max-sm:hidden"
                    onOpen={() => {
                        setFeedbackOpen(true);
                    }}
                />
            )}
            {feedbackEndpoint === null || !feedbackOpen ? null : (
                <Suspense fallback={null}>
                    <DashboardFeedbackDialog
                        endpoint={feedbackEndpoint}
                        open={feedbackOpen}
                        onClose={() => {
                            setFeedbackOpen(false);
                        }}
                    />
                </Suspense>
            )}
        </>
    );
}
