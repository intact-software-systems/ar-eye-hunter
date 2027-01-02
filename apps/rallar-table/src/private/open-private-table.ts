import { rallar } from '@shared-web/browser/rallar.ts';
import { enterTemporaryGame, type TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';

import { Either } from '@shared/resilience/Either.ts';

import { catalogue, playerCounts } from '../catalogue.ts';
import { isTableCreator } from '../kept-table/kept-table.ts';
import { scope } from '../table-participants.ts';
import type { TableRoom } from '../table-room.ts';
import { tableRules } from './private-table-rules.ts';

export async function openPrivateTable(
    entry: TemporaryGameEntry,
    signal: AbortSignal
): Promise<Either<string, TableRoom>> {
    const seat = await enterTemporaryGame(scope, entry, signal);
    const room = rallar.rooms.session(seat.roomRef);
    const group = room.snapshot()?.group;
    const rules = group && tableRules(group);
    const game = catalogue.find((item) => item.id === rules?.gameId);
    const count = group?.maxMembers;
    if (
        !group?.temporaryPlayerRoom || !game || rules?.rulesVersion !== game.version || !count ||
        !playerCounts(game).includes(count) || group.maxSessionsPerMember !== 1
    ) {
        return Either.ofLeft(
            'This page cannot play this private table. Reload the page on both devices and host a new table.'
        );
    }
    return Either.ofRight({
        room,
        game,
        count,
        creator: isTableCreator(group, rallar.session()?.clientId),
        temporary: { invitationSecret: seat.invitationSecret }
    });
}
