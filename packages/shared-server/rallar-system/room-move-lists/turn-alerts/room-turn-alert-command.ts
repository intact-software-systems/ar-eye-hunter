import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import type { RoomPlayerSession } from '@shared/api/room-move-lists/present-room-players.ts';
import {
    decodeRoomTurnAlertChange,
    type RoomTurnAlertChange
} from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import { assertSupportedPushDevice } from '../../room-events/event-web-push.ts';

export interface RoomTurnAlertCommand extends RoomPlayerSession {
    readonly requestId: string;
    readonly change: RoomTurnAlertChange;
}

export function decodeRoomTurnAlertCommand(value: unknown): RoomTurnAlertCommand {
    const command = requireRecord(value, 'Room turn alert command');
    requireExactKeys(
        command,
        ['roomRef', 'principalId', 'sessionId', 'requestId', 'change'],
        'Room turn alert command'
    );
    requireString(command.principalId, 'Room turn alert player');
    requireString(command.sessionId, 'Room turn alert session');
    requireString(command.requestId, 'Room turn alert request');
    const change = decodeRoomTurnAlertChange(command.change);
    if (change.action === 'enable') {
        assertSupportedPushDevice(change.subscription);
    }
    return {
        roomRef: decodeExactGroupRef(command.roomRef, 'Room turn alert command'),
        principalId: command.principalId,
        sessionId: command.sessionId,
        requestId: assertApiMutationRequestId(command.requestId),
        change
    };
}
