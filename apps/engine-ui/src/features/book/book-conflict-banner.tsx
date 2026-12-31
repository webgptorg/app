import { Banner, Button, ConfirmDialog, Dialog, Skeleton } from '@ptbk/ui';
import { lazy, Suspense, useState } from 'react';

import { m } from '../../paraglide/messages';

const BookDiffViewer = lazy(async () => ({ default: (await import('./editor/book-viewer')).BookViewer }));

interface Props {
    readonly draft: string;
    readonly saved: string;
    readonly onReload: () => void;
}

/** Give both editing tabs a way to inspect a concurrent save without giving up their shared draft. */
export function BookConflictBanner({ draft, saved, onReload }: Props) {
    const [showDiff, setShowDiff] = useState(false);
    const [confirmReload, setConfirmReload] = useState(false);
    return (
        <>
            <Banner
                tone="warning"
                title={m.book_conflict_title()}
                action={
                    <div className="flex flex-wrap gap-2">
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                                setShowDiff(true);
                            }}
                        >
                            {m.book_conflict_diff()}
                        </Button>
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                                setConfirmReload(true);
                            }}
                        >
                            {m.book_conflict_reload()}
                        </Button>
                    </div>
                }
            >
                {m.book_conflict_body()}
            </Banner>
            {confirmReload ? (
                <ConfirmDialog
                    open
                    tone="danger"
                    title={m.book_discard_title()}
                    description={m.book_discard_body()}
                    confirmLabel={m.book_discard_confirm()}
                    onClose={() => {
                        setConfirmReload(false);
                    }}
                    onConfirm={() => {
                        setConfirmReload(false);
                        onReload();
                    }}
                />
            ) : null}
            {showDiff ? (
                <Dialog
                    open
                    size="lg"
                    title={m.book_conflict_diff_title()}
                    description={m.book_conflict_diff_body()}
                    onClose={() => {
                        setShowDiff(false);
                    }}
                >
                    <Suspense fallback={<Skeleton shape="block" className="h-24 w-full" />}>
                        <BookDiffViewer source={draft} compareWith={saved} label={m.book_conflict_diff_title()} />
                    </Suspense>
                </Dialog>
            ) : null}
        </>
    );
}
