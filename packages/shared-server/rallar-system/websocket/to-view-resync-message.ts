import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { ViewResync } from '@shared/api/views/view-invalidation.ts';

export interface ToViewResyncMessageInput {
    readonly messageId: string;
    readonly serverPeerId: string;
    readonly createdAtEpochMs: number;
}

/** Asks a page to read its views again, because notices may have been lost. It names no account, room or view. */
export function toViewResyncMessage(
    { messageId, serverPeerId, createdAtEpochMs }: ToViewResyncMessageInput
): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs,
        senderId: serverPeerId,
        route: newALRoute(AppTopics.viewResync, messageId, 'all'),
        scope: 'all',
        typeId: AppTopics.viewResync,
        resource: { version: 1 } satisfies ViewResync
    });
    return { ...message, id: { ...message.id, msgId: messageId } };
}
