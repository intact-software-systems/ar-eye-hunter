import { requireExactOptionalKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import type { RoomPlayerSession } from '@shared/api/room-move-lists/present-room-players.ts';
import { decodeRoomDealTexts } from '@shared/api/room-move-lists/room-deal.ts';
import {
    decodeRoomMoveListChange,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import { computeRolledValues, decodeRolledValues } from '@shared/api/room-move-lists/room-roll.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { computeShuffledOrder } from '@shared/random/compute-shuffled-order.ts';

export interface RoomMoveListCommand extends RoomPlayerSession {
    readonly requestId: string;
    readonly change: RoomMoveListChange;
    /** A deal's values in the order they are given out. Absent until the server has admitted the deal, and on every other change. */
    readonly shuffled?: readonly string[];
    /** The values of the roll that a move asks for. Absent until the server has admitted the move, and on every other change. */
    readonly rolled?: readonly number[];
}

/** The command as it is stored: a deal is shuffled once and a roll drawn once, and each later attempt and retry uses that. */
export function toAdmittedRoomMoveListCommand(
    command: RoomMoveListCommand,
    random: () => number
): RoomMoveListCommand {
    const { change } = command;
    if (change.action === 'deal') {
        return { ...command, shuffled: computeShuffledOrder(change.values, random) };
    }
    return change.action === 'append' && change.roll !== undefined
        ? { ...command, rolled: computeRolledValues(change.roll, random) }
        : command;
}

export function decodeRoomMoveListCommand(value: unknown): RoomMoveListCommand {
    const command = requireRecord(value, 'Room move list command');
    requireExactOptionalKeys({
        value: command,
        required: ['roomRef', 'principalId', 'sessionId', 'requestId', 'change'],
        optional: ['shuffled', 'rolled'],
        label: 'Room move list command'
    });
    requireString(command.principalId, 'Room move list player');
    requireString(command.sessionId, 'Room move list session');
    requireString(command.requestId, 'Room move list request');
    const change = decodeRoomMoveListChange(command.change);
    return {
        roomRef: decodeExactGroupRef(command.roomRef, 'Room move list command'),
        principalId: command.principalId,
        sessionId: command.sessionId,
        requestId: assertApiMutationRequestId(command.requestId),
        change,
        ...(command.shuffled === undefined
            ? {}
            : { shuffled: decodeRoomDealTexts(command.shuffled, 'Shuffled values') }),
        ...(command.rolled === undefined
            ? {}
            : { rolled: decodeRolledValues(command.rolled, change.action === 'append' ? change.roll : undefined) })
    };
}
