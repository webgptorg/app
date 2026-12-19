import type { ClipboardEvent, DragEvent } from 'react';

type TransferSnapshot = Partial<Pick<DataTransfer, 'files' | 'items' | 'types'>>;

/**
 * Some browsers expose clipboard images through items rather than files. Taking the first populated view avoids
 * staging the same files twice. Read synchronously, before the event's DataTransfer store becomes protected again.
 */
function transferredFiles(transfer: TransferSnapshot): readonly File[] {
    const files = Array.from(transfer.files ?? []);
    if (files.length > 0) return files;
    return Array.from(transfer.items ?? []).flatMap((item) => {
        const file = item.kind === 'file' ? item.getAsFile() : null;
        return file === null ? [] : [file];
    });
}

function isFileDrag(transfer: TransferSnapshot): boolean {
    // During dragover browsers report the types, but not the files.
    return Array.from(transfer.types ?? []).includes('Files');
}

function isDirectory(item: Partial<Pick<DataTransferItem, 'webkitGetAsEntry'>>): boolean {
    return item.webkitGetAsEntry?.()?.isDirectory === true;
}

function droppedFiles(transfer: TransferSnapshot): readonly File[] {
    const items = Array.from(transfer.items ?? []);
    // Chromium can put directories in the FileList as zero-byte files. Ignore those entries, not genuine empty files.
    const directories = new Set(items.filter(isDirectory));
    if (directories.size === 0) return transferredFiles(transfer);
    return items.flatMap((item) => {
        const file = item.kind === 'file' && !directories.has(item) ? item.getAsFile() : null;
        return file === null ? [] : [file];
    });
}

type ReceiveFiles = (files: readonly File[]) => void;

/** Only file-bearing clipboard events override the browser's regular text paste. */
export function pasteFiles(event: ClipboardEvent<HTMLElement>, receive: ReceiveFiles): void {
    const files = transferredFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    receive(files);
}

/** Allow a file drop without disturbing normal text editing gestures. */
export function allowFileDrop(event: DragEvent<HTMLElement>): void {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
}

export function dropFiles(event: DragEvent<HTMLElement>, receive: ReceiveFiles): void {
    const files = droppedFiles(event.dataTransfer);
    if (files.length === 0 && !isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    if (files.length > 0) receive(files);
}

/** Paste/drop handlers for a form field. */
export function fileIntake(receive: ReceiveFiles | undefined) {
    if (receive === undefined) return {};
    return {
        onPaste: (event: ClipboardEvent<HTMLElement>) => {
            pasteFiles(event, receive);
        },
        onDragOver: allowFileDrop,
        onDrop: (event: DragEvent<HTMLElement>) => {
            dropFiles(event, receive);
        },
    };
}
