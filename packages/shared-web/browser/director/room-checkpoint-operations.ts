import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    assertOptionalRoomCheckpointSave,
    decodeRoomCheckpointRead,
    type RoomCheckpoint
} from '@shared/api/room-directors/room-checkpoint.ts';

import { readApiBaseUrl } from '../api-client-config.ts';
import { sendApiHttpRequest } from '../api/send-api-http-request.ts';
import { toStateGroupHttpPath } from '../api/state-http-path.ts';
import type { CreateBrowserRallarRoomsInput } from '../rooms/browser-rallar-rooms.ts';
import { roomGroupStateHttpApi } from '../rooms/room-group-state-http-api.ts';
import { captureRoomSession } from '../rooms/room-session-fence.ts';
import { explicitRoomRef } from '../state-read/observed-room.ts';

export namespace RoomCheckpointOperations {
    export interface SaveInput {
        readonly room: GroupRef;
        readonly save: RoomCheckpoint.Save;
        /** Reuse the same request ID to retry one save after a lost acknowledgement. */
        readonly requestId: string;
        readonly signal?: AbortSignal;
    }
}

export interface RoomCheckpointOperations {
    /** Saves as the appointed director. */
    saveCheckpoint(input: RoomCheckpointOperations.SaveInput): Promise<RoomCheckpoint>;
    /** Reads the room's latest save; null before its first save. */
    readCheckpoint(room: GroupRef, options?: { readonly signal?: AbortSignal; }): Promise<RoomCheckpoint | null>;
}

export function createRoomCheckpointOperations(
    services: Pick<CreateBrowserRallarRoomsInput, 'requireSession' | 'runAuthAwareOperation'>
): RoomCheckpointOperations {
    const { requireSession, runAuthAwareOperation } = services;
    return {
        saveCheckpoint: (input) => runAuthAwareOperation(() => saveCheckpoint(requireSession, input)),
        readCheckpoint: (roomRef, options = {}) =>
            runAuthAwareOperation(() => readCheckpoint(requireSession, roomRef, options))
    };
}

async function saveCheckpoint(
    requireSession: () => AuthSession,
    { room: roomRef, save, requestId, signal }: RoomCheckpointOperations.SaveInput
): Promise<RoomCheckpoint> {
    const room = explicitRoomRef(roomRef);
    const roomCheckpoint = structuredClone(save);
    assertOptionalRoomCheckpointSave(roomCheckpoint);
    const fence = captureRoomSession(requireSession, signal);
    fence.assertCurrent();
    const snapshot = await roomGroupStateHttpApi.updateGroup({
        groupId: room.groupId,
        scope: room,
        request: {
            actorPrincipalId: fence.session.clientId,
            actorSessionId: fence.session.sessionId,
            roomCheckpoint
        },
        options: { authSession: fence.session, requestId, signal }
    });
    fence.assertCurrent();
    validateAuthoritativeGroupSnapshot(snapshot, room);
    if (!isSameGroupRef(snapshot.group, room)) {
        throw new Error('Room checkpoint acknowledgement belongs to another room.');
    }
    return { revision: roomCheckpoint.expectedRevision + 1, value: roomCheckpoint.value };
}

async function readCheckpoint(
    requireSession: () => AuthSession,
    roomRef: GroupRef,
    { signal }: { readonly signal?: AbortSignal; }
): Promise<RoomCheckpoint | null> {
    const room = explicitRoomRef(roomRef);
    const fence = captureRoomSession(requireSession, signal);
    fence.assertCurrent();
    const read = await sendApiHttpRequest<undefined, ApiJsonValue>({
        baseUrl: readApiBaseUrl(),
        path: `${toStateGroupHttpPath(room, room.groupId)}/checkpoint`,
        method: 'GET',
        body: undefined,
        options: { authSession: fence.session, signal }
    });
    fence.assertCurrent();
    return decodeRoomCheckpointRead(read).checkpoint;
}
