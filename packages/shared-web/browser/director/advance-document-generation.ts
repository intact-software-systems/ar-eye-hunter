import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import { assertRoomDocumentAdvance, type RoomDocumentAdvance } from '@shared/api/room-directors/room-document-advance.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { explicitRoomRef } from '../state-read/observed-room.ts';
import { roomGroupStateHttpApi } from '../rooms/room-group-state-http-api.ts';
import { captureRoomSession } from '../rooms/room-session-fence.ts';

interface AdvanceDocumentGenerationInput {
    readonly room: GroupRef;
    readonly advance: RoomDocumentAdvance;
    readonly requireSession: () => AuthSession;
    readonly requestId: string;
    readonly signal?: AbortSignal;
}

export async function advanceDocumentGeneration(input: AdvanceDocumentGenerationInput): Promise<number> {
    const { advance, requestId, signal } = input;
    assertRoomDocumentAdvance({ ...advance });
    const room = explicitRoomRef(input.room);
    const fence = captureRoomSession(input.requireSession, signal);
    fence.assertCurrent();
    const snapshot = await roomGroupStateHttpApi.updateGroup({
        groupId: room.groupId, scope: room,
        request: { actorPrincipalId: fence.session.clientId, actorSessionId: fence.session.sessionId, roomDocumentAdvance: advance },
        options: { authSession: fence.session, requestId, signal }
    });
    fence.assertCurrent();
    validateAuthoritativeGroupSnapshot(snapshot, room);
    const metadata = snapshot.group.metadata;
    if (!isSameGroupRef(snapshot.group, room) || metadata.roomDocumentGeneration !== advance.expectedGeneration + 1 ||
        !jsonEquals(metadata.roomDocumentCheckpoint, advance.checkpoint)) {
        throw new Error('The room did not acknowledge the document generation and checkpoint.');
    }
    return advance.expectedGeneration + 1;
}
