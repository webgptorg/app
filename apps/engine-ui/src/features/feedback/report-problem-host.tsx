import { useQuery } from '@tanstack/react-query';
import { createContext, lazy, Suspense, use, useState } from 'react';
import type { ReactNode } from 'react';

import { useEngineApi } from '../../app/engine-api-context';
import { engineInfoQueryOptions } from '../engine/engine-queries';
import { reportTarget } from './report-problem';

// The reporter, its editor and capture load on first use, so they cost the shell nothing until then.
const ReportProblemDialog = lazy(() =>
    import('./report-problem-dialog').then((module) => ({ default: module.ReportProblemDialog })),
);

const ReportProblemContext = createContext<(() => void) | null>(null);

/**
 * Holds "Report a problem" for the whole shell, outside the phone drawer the account menu sits in: the drawer closes
 * when the reporter opens, and must not be in the screenshot.
 */
export function ReportProblemHost({ children }: { readonly children: ReactNode }) {
    const { data: engine } = useQuery({ ...engineInfoQueryOptions(useEngineApi()), enabled: false });
    const target = reportTarget(engine);
    const [open, setOpen] = useState(false);
    return (
        <ReportProblemContext
            value={
                target === null
                    ? null
                    : () => {
                          setOpen(true);
                      }
            }
        >
            {children}
            {target === null || !open ? null : (
                <Suspense fallback={null}>
                    <ReportProblemDialog
                        open
                        onClose={() => {
                            setOpen(false);
                        }}
                        dashboardUrl={target.dashboardUrl}
                        engineId={target.engineId}
                    />
                </Suspense>
            )}
        </ReportProblemContext>
    );
}

/** Opens the reporter, or null where there is none (no https dashboard, an engine on API 1.0, outside the shell). */
export function useReportProblem(): (() => void) | null {
    return use(ReportProblemContext);
}
