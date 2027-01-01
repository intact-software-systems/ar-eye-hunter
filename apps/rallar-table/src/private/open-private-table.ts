import { rallar } from '@shared-web/browser/rallar.ts';
import { enterTemporaryGame, type TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';

import { catalogue } from '../catalogue.ts';
import { scope } from '../table-participants.ts';
import type { TableRoom } from '../table-room.ts';
import { tableRules } from './private-table-rules.ts';

export async function openPrivateTable(entry: TemporaryGameEntry, signal: AbortSignal): Promise<TableRoom> {
    const seat = await enterTemporaryGame(scope, entry, signal);
    const room = rallar.rooms.session(seat.roomRef);
    const group = room.snapshot()?.group;
    const rules = group && tableRules(group);
    const game = catalogue.find((item) => item.id === rules?.gameId);
    const count = group?.maxMembers;
    if (
        !group?.temporaryPlayerRoom || !game || rules?.rulesVersion !== game.version || !count ||
        rules.playerCount !== count || group.maxSessionsPerMember !== 1
    ) {
        throw new Error('This is not a supported private table.');
    }
    return {
        room,
        game,
        count,
        authority: rules.authority,
        creator: group.ownerPrincipalId === rallar.session()?.clientId,
        temporary: { invitationSecret: seat.invitationSecret }
    };
}
