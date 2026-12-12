import { MessageId } from '@ptbk/engine-api';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { loadChat } from '../../features/chat/chat-loader';
import { ChatNotFound, ChatPending } from '../../features/chat/chat-route-states';
import { ThreadPage } from '../../features/chat/thread-page';

export const Route = createFileRoute('/chats/$chatId')({
    staticData: { fillViewport: true },
    validateSearch: z.object({ message: MessageId.optional().catch(undefined) }),
    loader: ({ context, params }) => loadChat(context, params.chatId),
    component: ThreadPage,
    pendingComponent: ChatPending,
    notFoundComponent: ChatNotFound,
});
