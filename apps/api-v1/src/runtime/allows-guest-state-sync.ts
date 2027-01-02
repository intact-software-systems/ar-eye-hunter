import { decodeStateSyncMessage } from '@shared-server/rallar-system/state-sync/state-sync-payload.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { RoomGuestRequest } from '@shared/api/room-guests/room-guest-seat.ts';
import { decodeStateSnapshotPage, isStateSnapshotTopic } from '@shared/api/state-snapshot-page.ts';
import { decodeViewInvalidationMessage, decodeViewResyncMessage } from '@shared/api/views/view-invalidation.ts';

/** A guest may synchronize the admitted room and its own scoped connection state. */
export function allowsGuestStateSync(message: ALMessage, guest: RoomGuestRequest): boolean {
    const topic = message.route.topicId;
    if (topic === AppTopics.viewInvalidated) {
        const notice = decodeIfValid(message, decodeViewInvalidationMessage);
        // Event participants may be on a court while the event is in its lobby.
        // An access, move list or viewing change belongs only to the exact admitted room.
        return notice !== undefined && (notice.resource === 'room-event' ||
            ((notice.resource === 'room-access' || notice.resource === 'room-move-list' ||
                notice.resource === 'room-viewing') && notice.groupId === guest.roomRef.groupId)) &&
            notice.principalId === guest.clientId && isSameGroupScope(notice.scope, guest.roomRef);
    }
    if (topic === AppTopics.viewResync) {
        return decodeIfValid(message, decodeViewResyncMessage) !== undefined;
    }
    if (topic === AppTopics.clientStateEvent) {
        const sync = decodeStateSyncMessage(message);
        return sync.kind === 'decoded' && sync.payload.kind === 'client-event' &&
            sync.payload.event.principalId === guest.clientId &&
            sync.payload.event.applicationId === guest.roomRef.applicationId &&
            sync.payload.event.workspaceId === guest.roomRef.workspaceId;
    }
    if (isStateSnapshotTopic(topic)) {
        const page = decodeStateSnapshotPage(message, guest.roomRef).right;
        return !!page && ((page.scope.kind === 'group' && page.scope.resourceId === guest.roomRef.groupId) ||
            (topic === AppTopics.clientStateSnapshot && page.scope.kind === 'principal' &&
                page.scope.resourceId === guest.clientId));
    }
    return false;
}

function decodeIfValid<Decoded>(message: ALMessage, decode: (message: ALMessage) => Decoded): Decoded | undefined {
    try {
        return decode(message);
    }
    catch (error) {
        if (error instanceof TypeError || error instanceof SyntaxError) {
            return undefined;
        }
        throw error;
    }
}
