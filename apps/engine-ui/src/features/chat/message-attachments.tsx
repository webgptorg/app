import { FileText } from 'lucide-react';

import { m } from '../../paraglide/messages';
import { FileDownload } from '../files/file-download';
import type { ChatAttachment } from './chat-attachments';

/** Downloads are separate from text-only history and the unsaved book's test chat. */
export function MessageAttachments({
    attachments,
    canDownload,
}: {
    readonly attachments: readonly ChatAttachment[];
    readonly canDownload: boolean;
}) {
    return (
        <ul aria-label={m.chat_attachments_list()} className="flex flex-wrap gap-1">
            {attachments.map((file) => (
                <li key={file.id} className="max-w-full min-w-0">
                    {canDownload ? (
                        <FileDownload file={{ ...file, scan: null }} variant="ghost" showName />
                    ) : (
                        <span className="flex min-w-0 items-center gap-1.5 rounded-control bg-neutral-soft px-2 py-1 text-xs">
                            <FileText aria-hidden className="size-3.5 shrink-0 text-text-muted" />
                            <span className="truncate" title={file.name}>
                                {file.name}
                            </span>
                        </span>
                    )}
                </li>
            ))}
        </ul>
    );
}
