import { rallar } from '@shared-web/browser/rallar.ts';
import { enterTemporaryGame, type TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { catalogue, playerCounts } from '../catalogue.ts';
import { scope } from '../table-participants.ts';
import type { TableRoom } from '../table-room.ts';
import { tableRules } from './private-table-rules.ts';

export async function openPrivateTable(entry: TemporaryGameEntry, signal: AbortSignal): Promise<TableRoom> {
    const seat = await enterTemporaryGame(scope, entry, signal);
    const room = rallar.rooms.session(seat.roomRef);
    const group = room.snapshot()?.group;
    const table = group && resolvePrivateGame(group);
    if (!table) {
        throw new Error('This is not a supported private table.');
    }
    return {
        room,
        ...table,
        creator: group.ownerPrincipalId === rallar.session()?.clientId,
        temporary: { invitationSecret: seat.invitationSecret }
    };
}

/** The game and seats of a private table. A party is a temporary room too, but it names no game with that many seats. */
export function resolvePrivateGame(group: GroupSnapshot['group']): Pick<TableRoom, 'game' | 'count'> | undefined {
    const rules = group.temporaryPlayerRoom && tableRules(group);
    const game = rules && catalogue.find((item) => item.id === rules.gameId && item.version === rules.rulesVersion);
    const count = group.maxMembers;
    if (game && count && playerCounts(game).includes(count) && group.maxSessionsPerMember === 1) {
        return { game, count };
    }
}
