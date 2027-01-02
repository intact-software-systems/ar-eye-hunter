import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import { decodeRoomDealTexts } from '@shared/api/room-move-lists/room-deal.ts';
import {
    decodeRoomMoveListChange,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import { computeShuffledOrder } from '@shared/random/compute-shuffled-order.ts';

import { decodeRoomPlayerCommand, type RoomPlayerCommand } from '../room-players/room-player-command.ts';

export interface RoomMoveListCommand extends RoomPlayerCommand<RoomMoveListChange> {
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
    const { shuffled, ...command } = requireRecord(value, 'Room move list command');
    return {
        ...decodeRoomPlayerCommand(command, decodeRoomMoveListChange, 'Room move list command'),
        ...(shuffled === undefined ? {} : { shuffled: decodeRoomDealTexts(shuffled, 'Shuffled values') })
    };
}
