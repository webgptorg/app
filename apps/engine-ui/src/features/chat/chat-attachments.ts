import { FileName, KNOWN_CAPABILITIES, MAX_CHAT_ATTACHMENTS } from '@ptbk/engine-api';
import type { ReadMessage } from '@ptbk/engine-api';
import { useEffect, useRef, useState } from 'react';

import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';

export type ChatAttachment = NonNullable<ReadMessage['attachments']>[number];

export type UploadAttachment = (file: File, signal: AbortSignal) => Promise<ChatAttachment | null>;

const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;

/** Upload directly to the member's engine. The file is associated with a chat only when the message is accepted. */
export function useChatAttachmentUpload(): UploadAttachment | undefined {
    const engineApi = useEngineApi();
    const allowed = useAllows({ capability: KNOWN_CAPABILITIES.chatAttachments, permission: 'files.write' });
    if (!allowed) return undefined;
    return async (file, signal) => {
        const name = FileName.safeParse(file.name);
        if (!name.success) return null;
        const response = await engineApi.files.upload(
            { file, name: name.data, purpose: 'attachment' },
            AbortSignal.any([signal, AbortSignal.timeout(UPLOAD_TIMEOUT_MS)]),
        );
        return response.kind === 'ok' ? { id: response.data.id, name: response.data.name } : null;
    };
}

export interface DraftAttachment {
    readonly key: number;
    readonly file: File;
    readonly uploaded: ChatAttachment | null;
}

interface DraftState {
    readonly files: readonly DraftAttachment[];
    readonly excess: number;
}

/** Stage locally until Send, retaining any successful uploads when another file or the send fails. */
export function useDraftAttachments(upload: UploadAttachment | undefined) {
    const [{ files, excess }, setDraft] = useState<DraftState>({ files: [], excess: 0 });
    const [failed, setFailed] = useState<readonly string[]>([]);
    const [uploading, setUploading] = useState(false);
    const nextKey = useRef(0);
    const batch = useRef<AbortController | null>(null);
    useEffect(
        () => () => {
            batch.current?.abort();
        },
        [],
    );

    const add = (chosen: readonly File[]) => {
        const incoming = chosen
            .slice(0, MAX_CHAT_ATTACHMENTS)
            .map((file) => ({ key: nextKey.current++, file, uploaded: null }));
        setDraft((current) => {
            const room = MAX_CHAT_ATTACHMENTS - current.files.length;
            return { files: [...current.files, ...incoming.slice(0, room)], excess: Math.max(0, chosen.length - room) };
        });
    };
    const remove = (key: number) => {
        setDraft((current) => ({ files: current.files.filter((file) => file.key !== key), excess: 0 }));
        setFailed([]);
    };
    const clear = () => {
        setDraft({ files: [], excess: 0 });
        setFailed([]);
    };
    const uploadAll = async (): Promise<readonly ChatAttachment[] | null> => {
        if (files.length === 0) return [];
        if (upload === undefined) return null;
        const controller = new AbortController();
        batch.current = controller;
        const ready: ChatAttachment[] = [];
        const next: DraftAttachment[] = [];
        const refused: string[] = [];
        setFailed([]);
        setUploading(files.some(({ uploaded }) => uploaded === null));
        for (const draft of files) {
            if (controller.signal.aborted) return null;
            const uploaded = draft.uploaded ?? (await upload(draft.file, controller.signal).catch(() => null));
            if (uploaded === null) refused.push(draft.file.name);
            else ready.push(uploaded);
            next.push({ ...draft, uploaded });
        }
        if (controller.signal.aborted) return null;
        batch.current = null;
        setUploading(false);
        setDraft((current) => ({ ...current, files: next }));
        setFailed(refused);
        return refused.length === 0 ? ready : null;
    };

    return { files, failed, excess, uploading, add, remove, clear, uploadAll };
}
