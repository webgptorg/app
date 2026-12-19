import { FileId, MAX_CHAT_ATTACHMENTS } from '@ptbk/engine-api';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { renderUi } from '../../testing/render-ui';
import type { ChatAttachment, UploadAttachment } from './chat-attachments';
import { Composer } from './composer';

const image = new File(['pixels'], 'screenshot.png', { type: 'image/png' });
const opaque = new File(['arbitrary bytes'], 'proposal.custom');
const attachment = (file: File) => ({ id: FileId.parse(`id-${file.name.replaceAll('.', '-')}`), name: file.name });

function setup(enabled = true) {
    const upload = vi.fn<UploadAttachment>((file) => Promise.resolve(attachment(file)));
    const send = vi.fn<(content: string, attachments?: readonly ChatAttachment[]) => Promise<boolean>>(() =>
        Promise.resolve(true),
    );
    const user = userEvent.setup();
    renderUi(
        <Composer
            label="Message"
            placeholder="Message"
            busy={false}
            uploadAttachment={enabled ? upload : undefined}
            onSend={send}
        />,
    );
    const box = screen.getByRole('textbox', { name: 'Message' });
    const submit = screen.getByRole('button', { name: 'Send' });
    return { box, submit, send, upload, user };
}

function pasteImage(box: HTMLElement) {
    return fireEvent.paste(box, {
        clipboardData: { files: [], items: [{ kind: 'file', getAsFile: () => image }], types: ['Files'] },
    });
}

function drop(box: HTMLElement, files: readonly File[]) {
    return fireEvent.drop(box, { dataTransfer: { files, types: ['Files'] } });
}

describe('chat composer attachments', () => {
    it('stages an image pasted from the clipboard and any type of dropped file, without uploading before Send', async () => {
        const { box, submit, send, upload, user } = setup();
        expect(pasteImage(box)).toBe(false);
        const drag = { types: ['Files'], files: [], dropEffect: 'none' };
        expect(fireEvent.dragOver(box, { dataTransfer: drag })).toBe(false);
        expect(drag.dropEffect).toBe('copy');
        expect(drop(box, [opaque])).toBe(false);
        const list = screen.getByRole('list', { name: 'Attachments' });
        expect(within(list).getByText(image.name)).toBeTruthy();
        expect(within(list).getByText(opaque.name)).toBeTruthy();
        expect(upload).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: /attach|add files/iu })).toBeNull();

        await user.click(submit);
        await waitFor(() => {
            expect(send).toHaveBeenCalledWith('', [attachment(image), attachment(opaque)]);
        });
        expect(upload.mock.calls.map(([file]) => file)).toEqual([image, opaque]);
        expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
    });

    it('does not override plain text paste or text drag/drop, and can remove a file before sending', async () => {
        const { box, send, upload, user } = setup();
        expect(fireEvent.dragOver(box, { dataTransfer: { types: ['text/plain'] } })).toBe(true);
        expect(fireEvent.drop(box, { dataTransfer: { types: ['text/plain'], files: [] } })).toBe(true);
        await user.click(box);
        await user.paste('Read it');
        expect((box as HTMLTextAreaElement).value).toBe('Read it');
        drop(box, [opaque]);
        await user.click(screen.getByRole('button', { name: `Remove ${opaque.name}` }));
        await user.keyboard('{Enter}');
        expect(send).toHaveBeenCalledWith('Read it');
        expect(upload).not.toHaveBeenCalled();
    });

    it('keeps the whole draft on a partial upload failure and reuses successful uploads on retry', async () => {
        const { box, submit, send, upload, user } = setup();
        upload.mockResolvedValueOnce(attachment(image)).mockRejectedValueOnce(new Error('upload interrupted'));
        drop(box, [image, opaque]);
        await user.click(box);
        await user.paste('Keep this draft');
        await user.click(submit);
        expect(await screen.findByText(/Could not upload proposal\.custom/)).toBeTruthy();
        expect((box as HTMLTextAreaElement).value).toBe('Keep this draft');
        expect(screen.getByText(image.name)).toBeTruthy();
        expect(screen.getByText(opaque.name)).toBeTruthy();
        expect(send).not.toHaveBeenCalled();

        // A message refusal also keeps the changes and both uploaded IDs.
        send.mockResolvedValueOnce(false);
        await user.click(submit);
        await waitFor(() => {
            expect((box as HTMLTextAreaElement).value).toBe('Keep this draft');
        });
        expect(screen.getByText(opaque.name)).toBeTruthy();
        await user.click(submit);
        await waitFor(() => {
            expect(send).toHaveBeenCalledTimes(2);
        });
        expect(send).toHaveBeenLastCalledWith('Keep this draft', [attachment(image), attachment(opaque)]);
        expect(upload.mock.calls.map(([file]) => file)).toEqual([image, opaque, opaque]);
    });

    it('caps the number of files in a message', () => {
        const { box } = setup();
        drop(
            box,
            Array.from({ length: MAX_CHAT_ATTACHMENTS + 1 }, (_, index) => new File(['a'], `${String(index)}.bin`)),
        );
        const list = screen.getByRole('list', { name: 'Attachments' });
        expect(within(list).getAllByRole('listitem')).toHaveLength(MAX_CHAT_ATTACHMENTS);
        expect(screen.getByText(/extra files were not added/)).toBeTruthy();
    });

    it('does not turn a dragged directory into an empty attachment', () => {
        const { box } = setup();
        const directory = new File([], 'folder');
        const emptyFile = new File([], 'empty.txt');
        expect(
            fireEvent.drop(box, {
                dataTransfer: {
                    types: ['Files'],
                    files: [directory, emptyFile],
                    items: [
                        {
                            kind: 'file',
                            getAsFile: () => directory,
                            webkitGetAsEntry: () => ({ isDirectory: true }),
                        },
                        { kind: 'file', getAsFile: () => emptyFile, webkitGetAsEntry: () => ({ isDirectory: false }) },
                    ],
                },
            }),
        ).toBe(false);
        expect(screen.queryByText(directory.name)).toBeNull();
        expect(screen.getByText(emptyFile.name)).toBeTruthy();
    });

    it('does not intercept paste or drop without attachment support', () => {
        const { box } = setup(false);
        expect(pasteImage(box)).toBe(true);
        expect(drop(box, [opaque])).toBe(true);
        expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
    });
});
