import { decodeAppChosenId } from '../../../encoding/decode-app-chosen-id.ts';
import { decodeExactGroupRef } from '../../../encoding/decode-exact-group-ref.ts';
import { requireExactKeys, requirePositiveInteger, requireRecord } from '../../exact-object-decoding.ts';
import type { GroupRef } from '../../group-types.ts';

/** The Web Push payload that tells a player about a move. The page's service worker words it. */
export interface RoomTurnAlertMessage {
    readonly type: 'rallar-your-turn';
    readonly room: GroupRef;
    readonly listId: string;
    readonly moveNumber: number;
    /** One per room and player, so a later alert replaces an earlier one. */
    readonly tag: string;
}

export function decodeRoomTurnAlertMessage(value: unknown): RoomTurnAlertMessage {
    const message = requireRecord(value, 'Turn notification');
    requireExactKeys(message, ['type', 'room', 'listId', 'moveNumber', 'tag'], 'Turn notification');
    if (message.type !== 'rallar-your-turn') {
        throw new TypeError('Turn notification type is invalid');
    }
    if (typeof message.tag !== 'string' || !/^[0-9a-f]{32}$/u.test(message.tag)) {
        throw new TypeError('Turn notification tag is invalid');
    }
    requirePositiveInteger(message.moveNumber, 'Turn notification move number');
    return {
        type: message.type,
        room: decodeExactGroupRef(message.room, 'Turn notification room'),
        listId: decodeAppChosenId(message.listId, 'Turn notification list id'),
        moveNumber: message.moveNumber,
        tag: message.tag
    };
}
