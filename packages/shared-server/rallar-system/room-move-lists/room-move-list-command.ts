import { requireExactOptionalKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import type { RoomPlayerSession } from '@shared/api/room-move-lists/present-room-players.ts';
import { decodeRoomDealTexts } from '@shared/api/room-move-lists/room-deal.ts';
import {
    decodeRoomMoveListChange,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { computeShuffledOrder } from '@shared/random/compute-shuffled-order.ts';

export interface RoomMoveListCommand extends RoomPlayerSession {
    readonly requestId: string;
    readonly change: RoomMoveListChange;
    /** A deal's values in the order they are given out. Absent until the server has admitted the deal, and on every other change. */
    readonly shuffled?: readonly string[];
}

/** The command as it is stored: a deal is shuffled once, and each later attempt and retry uses that order. */
export function toAdmittedRoomMoveListCommand(
    command: RoomMoveListCommand,
    random: () => number
): RoomMoveListCommand {
    return command.change.action === 'deal'
        ? { ...command, shuffled: computeShuffledOrder(command.change.values, random) }
        : command;
}

export function decodeRoomMoveListCommand(value: unknown): RoomMoveListCommand {
    const command = requireRecord(value, 'Room move list command');
    requireExactOptionalKeys({
        value: command,
        required: ['roomRef', 'principalId', 'sessionId', 'requestId', 'change'],
        optional: ['shuffled'],
        label: 'Room move list command'
    });
    requireString(command.principalId, 'Room move list player');
    requireString(command.sessionId, 'Room move list session');
    requireString(command.requestId, 'Room move list request');
    return {
        roomRef: decodeExactGroupRef(command.roomRef, 'Room move list command'),
        principalId: command.principalId,
        sessionId: command.sessionId,
        requestId: assertApiMutationRequestId(command.requestId),
        change: decodeRoomMoveListChange(command.change),
        ...(command.shuffled === undefined
            ? {}
            : { shuffled: decodeRoomDealTexts(command.shuffled, 'Shuffled values') })
    };
}
