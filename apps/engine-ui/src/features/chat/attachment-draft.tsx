import { IconButton, Spinner } from '@ptbk/ui';
import { FileText, X } from 'lucide-react';

import { m } from '../../paraglide/messages';
import type { DraftAttachment } from './chat-attachments';

/** Only present after a paste or drop. There is deliberately no new attach button. */
export function AttachmentDraft({
    files,
    uploading,
    disabled,
    onRemove,
}: {
    readonly files: readonly DraftAttachment[];
    readonly uploading: boolean;
    readonly disabled: boolean;
    readonly onRemove: (key: number) => void;
}) {
    return (
        <div className="flex flex-col gap-1.5 px-3 pb-2">
            <ul aria-label={m.chat_attachments_list()} className="flex flex-wrap gap-1.5">
                {files.map(({ key, file }) => (
                    <li
                        key={key}
                        className="flex max-w-full min-w-0 items-center gap-1.5 rounded-control bg-neutral-soft py-0.5 ps-2 pe-0.5 text-sm"
                    >
                        <FileText aria-hidden className="size-3.5 shrink-0 text-text-muted" />
                        <span className="min-w-0 truncate font-mono text-xs" title={file.name}>
                            {file.name}
                        </span>
                        <IconButton
                            variant="ghost"
                            size="sm"
                            label={m.onboarding_files_remove({ name: file.name })}
                            icon={<X aria-hidden className="size-3.5" />}
                            disabled={disabled}
                            onClick={() => {
                                onRemove(key);
                            }}
                        />
                    </li>
                ))}
            </ul>
            {uploading ? (
                <span className="flex items-center gap-2 text-sm text-text-muted" role="status">
                    <Spinner size="sm" announce={false} />
                    {m.files_upload_uploading()}
                </span>
            ) : null}
        </div>
    );
}
