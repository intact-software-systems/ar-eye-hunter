import { rallar } from '@shared-web/browser/rallar.ts';
import { enterTemporaryGame, type TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { catalogue, playerCounts } from '../catalogue.ts';
import { scope } from '../table-participants.ts';
import type { TableRoom } from '../table-room.ts';
import { leavePrivateTable } from './leave-private-table.ts';
import { isPrivateTableName, rulesChangedNotice, tableRules } from './private-table-rules.ts';

/** Left tells the player why they cannot play at the table. They have then left it. */
export async function openPrivateTable(
    entry: TemporaryGameEntry,
    signal: AbortSignal
): Promise<Either<string, TableRoom>> {
    const seat = await enterTemporaryGame(scope, entry, signal);
    const room = rallar.rooms.session(seat.roomRef);
    const group = room.snapshot()?.group;
    const creator = group?.ownerPrincipalId === rallar.session()?.clientId;
    const table = group && resolvePrivateGame(group);
    if (!table && group && isPrivateTableName(group.displayName ?? '') && !tableRules(group)) {
        await leavePrivateTable({ room, creator });
        return Either.ofLeft(rulesChangedNotice);
    }
    if (!table) {
        throw new Error('This is not a supported private table.');
    }
    return Either.ofRight({
        room,
        ...table,
        creator,
        temporary: { invitationSecret: seat.invitationSecret }
    });
}

/** The game and seats of a private table that this page can play. */
export function resolvePrivateGame(group: GroupSnapshot['group']): Pick<TableRoom, 'game' | 'count'> | undefined {
    const rules = group.temporaryPlayerRoom && tableRules(group);
    const game = rules && catalogue.find((item) => item.id === rules.gameId && item.version === rules.rulesVersion);
    const count = group.maxMembers;
    if (game && count && playerCounts(game).includes(count) && group.maxSessionsPerMember === 1) {
        return { game, count };
    }
}
