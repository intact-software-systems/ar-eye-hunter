import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef, PrincipalId, SessionId } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeRoomMoveListChange,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

export interface RoomMoveListCommand {
    readonly roomRef: GroupRef;
    readonly principalId: PrincipalId;
    readonly sessionId: SessionId;
    readonly requestId: string;
    readonly change: RoomMoveListChange;
}

export function decodeRoomMoveListCommand(value: unknown): RoomMoveListCommand {
    const command = requireRecord(value, 'Room move list command');
    requireExactKeys(
        command,
        ['roomRef', 'principalId', 'sessionId', 'requestId', 'change'],
        'Room move list command'
    );
    requireString(command.principalId, 'Room move list player');
    requireString(command.sessionId, 'Room move list session');
    requireString(command.requestId, 'Room move list request');
    return {
        roomRef: decodeExactGroupRef(command.roomRef, 'Room move list command'),
        principalId: command.principalId,
        sessionId: command.sessionId,
        requestId: assertApiMutationRequestId(command.requestId),
        change: decodeRoomMoveListChange(command.change)
    };
}
