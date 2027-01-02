import {
    decodeRoomTurnAlertChange,
    type RoomTurnAlertChange
} from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';

import { assertSupportedPushDevice } from '../../room-events/event-web-push.ts';
import { decodeRoomPlayerCommand, type RoomPlayerCommand } from '../../room-players/room-player-command.ts';

export function decodeRoomTurnAlertCommand(value: unknown): RoomPlayerCommand<RoomTurnAlertChange> {
    return decodeRoomPlayerCommand(value, decodeSupportedRoomTurnAlertChange, 'Room turn alert command');
}

/** A change that names only a push service to which the server sends. */
export function decodeSupportedRoomTurnAlertChange(value: unknown): RoomTurnAlertChange {
    const change = decodeRoomTurnAlertChange(value);
    if (change.action === 'enable') {
        assertSupportedPushDevice(change.subscription);
    }
    return change;
}
