import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';

import { gameNightNavigation } from '../game-night-navigation.ts';
import type { GameNightChoices } from '../pending-creation.ts';
import { isNightGame, nightTitle, supportsTurnClock } from '../round.ts';
import { isCourtGame, matchedNight } from '../table-layout.ts';
import { tableRollout } from '../table-rollout.ts';

export function readHostChoices(form: FormData, displayName: string): GameNightChoices | string {
    const match = gameNightNavigation.match;
    const game = match ? gameNightNavigation.matchedGame : form.get('game');
    if (!isNightGame(game)) {
        return 'Choose an available game.';
    }
    const timed = match ? matchedNight.timed : !form.get('secondGame') && supportsTurnClock(game) && form.has('timed');
    const second = String(form.get('secondGame') ?? '');
    const secondGame = second && second !== game ? second : undefined;
    if (
        secondGame !== undefined && (match || !form.has('twoTables') || form.has('computer') ||
            !tableRollout.hostCourtGames || !tableRollout.hostExtraGames || !isCourtGame(game) ||
            (!isCourtGame(secondGame) && !(secondGame === 'hearts' && game === 'checkers' && tableRollout.hostHearts)))
    ) {
        return 'Choose supported games for two human tables.';
    }
    if (!isRoomGuestDisplayName(nightTitle(game, displayName, { timed, secondGame }))) {
        return 'Please shorten your display name to fit the game title.';
    }
    const layout = match
        ? matchedNight.layout
        : form.has('computer')
        ? 'mixed'
        : form.has('twoTables')
        ? secondGame === 'hearts' ? 'hearts' : 'double'
        : 'single';
    return { match, game, secondGame, displayName, layout, timed };
}
