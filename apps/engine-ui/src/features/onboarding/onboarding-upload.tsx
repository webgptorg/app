import { FileName } from '@ptbk/engine-api';
import type { FileId } from '@ptbk/engine-api';
import { Button, IconButton, Spinner } from '@ptbk/ui';
import { FileText, Paperclip, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { useEngineApi } from '../../app/engine-api-context';
import { m } from '../../paraglide/messages';

interface UploadedFile {
    readonly id: FileId;
    readonly name: string;
}

const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const DELETE_TIMEOUT_MS = 30_000;

/**
 * Files for the engine during setup, uploaded through `files@1` (purpose `upload`) before the answer names them. The
 * engine enforces its limits; a file it refuses is reported by name and left out.
 */
export function useOnboardingUpload(maxFiles: number) {
    const engineApi = useEngineApi();
    const [files, setFiles] = useState<readonly UploadedFile[]>([]);
    const [uploading, setUploading] = useState(0);
    const [refused, setRefused] = useState<readonly string[]>([]);
    const taken = useRef(0);
    const queue = useRef(Promise.resolve());
    const controllers = useRef(new Set<AbortController>());

    useEffect(() => {
        const live = controllers.current;
        return () => {
            for (const controller of live) controller.abort();
        };
    }, []);

    const add = (chosen: readonly File[]) => {
        if (chosen.length === 0) return;
        // Reservations include queued files: another paste or drop can arrive before an upload finishes.
        const room = Math.max(0, maxFiles - taken.current);
        const batch = chosen.slice(0, room);
        setRefused(chosen.slice(room).map(({ name }) => name));
        if (batch.length === 0) return;
        taken.current += batch.length;
        setUploading((count) => count + batch.length);
        const controller = new AbortController();
        const aborted = () => controller.signal.aborted;
        controllers.current.add(controller);
        queue.current = queue.current
            .then(async () => {
                for (const file of batch) {
                    if (aborted()) return;
                    const name = FileName.safeParse(file.name);
                    const response = name.success
                        ? await engineApi.files
                              .upload(
                                  { file, name: name.data, purpose: 'upload' },
                                  AbortSignal.any([controller.signal, AbortSignal.timeout(UPLOAD_TIMEOUT_MS)]),
                              )
                              .catch(() => null)
                        : null;
                    if (aborted()) return;
                    if (response?.kind === 'ok') {
                        const { id, name: uploadedName } = response.data;
                        setFiles((earlier) => [...earlier, { id, name: uploadedName }]);
                    } else {
                        taken.current -= 1;
                        setRefused((earlier) => [...earlier, file.name]);
                    }
                    setUploading((count) => count - 1);
                }
            })
            .finally(() => {
                controllers.current.delete(controller);
            });
    };

    const remove = (id: FileId) => {
        taken.current -= 1;
        setFiles((earlier) => earlier.filter((file) => file.id !== id));
        // Release the engine's staging quota before sending later files. A cleanup failure never adds the file back.
        queue.current = queue.current.then(async () => {
            await engineApi.files.delete(id, AbortSignal.timeout(DELETE_TIMEOUT_MS)).catch(() => null);
        });
    };

    return { files, refused, uploading, add, remove, full: files.length >= maxFiles };
}

export function OnboardingUpload({
    upload,
    busy,
}: {
    readonly upload: ReturnType<typeof useOnboardingUpload>;
    readonly busy: boolean;
}) {
    const { add, remove, files, full, refused, uploading } = upload;
    const input = useRef<HTMLInputElement>(null);
    return (
        <div className="flex flex-col gap-2">
            <input
                ref={input}
                type="file"
                multiple
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(event) => {
                    const chosen = [...(event.target.files ?? [])];
                    event.target.value = '';
                    if (!busy) add(chosen);
                }}
            />
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    size="sm"
                    disabled={busy || uploading > 0 || full}
                    onClick={() => {
                        input.current?.click();
                    }}
                >
                    <Paperclip aria-hidden className="size-4" />
                    {m.onboarding_files_add()}
                </Button>
                {uploading > 0 ? (
                    <span className="flex items-center gap-2 text-sm text-text-muted" role="status">
                        <Spinner size="sm" announce={false} />
                        {m.onboarding_files_uploading({ count: uploading })}
                    </span>
                ) : null}
            </div>
            {files.length === 0 ? null : (
                // Added files as quiet chips, like attachments waiting in a composer.
                <ul aria-label={m.onboarding_files_list()} className="flex flex-wrap gap-1.5">
                    {files.map((file) => (
                        <li
                            key={file.id}
                            className="flex max-w-full min-w-0 items-center gap-1.5 rounded-control bg-neutral-soft py-0.5 ps-2 pe-0.5 text-sm"
                        >
                            <FileText aria-hidden className="size-3.5 shrink-0 text-text-muted" />
                            {/* File names are the member's own, but still text nodes. */}
                            <span className="min-w-0 truncate font-mono text-xs">{file.name}</span>
                            <IconButton
                                variant="ghost"
                                size="sm"
                                label={m.onboarding_files_remove({ name: file.name })}
                                icon={<X aria-hidden className="size-3.5" />}
                                disabled={busy}
                                onClick={() => {
                                    remove(file.id);
                                }}
                            />
                        </li>
                    ))}
                </ul>
            )}
            {refused.length === 0 ? null : (
                <p className="text-xs text-danger">{m.onboarding_files_refused({ names: refused.join(', ') })}</p>
            )}
        </div>
    );
}
