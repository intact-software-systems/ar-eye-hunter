import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

import { battleship } from '../src/battleship/battleship.ts';
import { checkers } from '../src/checkers/checkers.ts';
import { isPath } from '../src/checkers/is-position.ts';
import { fourInARow } from '../src/four-in-a-row/four-in-a-row.ts';
import * as FourInARow from '../src/four-in-a-row/is-position.ts';
import type { NightGame, PublicPositions } from '../src/game-night/round.ts';
import { hex } from '../src/hex/hex.ts';
import * as Hex from '../src/hex/is-position.ts';
import * as Reversi from '../src/reversi/is-position.ts';
import { reversi } from '../src/reversi/reversi.ts';
import {
    createMatch,
    playTurn,
    type Match,
    type Turn
} from '../src/table-match.ts';

const navalRules = battleship.rules(2);

export type RoundMatch =
    | {
        [Game in keyof PublicPositions]: { readonly game: Game; readonly match: Match<PublicPositions[Game]>; };
    }[keyof PublicPositions]
    | { readonly game: 'battleship'; readonly match: Match<ReturnType<typeof navalRules.initial>>; };

export function createRoundMatch(game: NightGame, id: string): RoundMatch {
    switch (game) {
        case 'checkers':
            return { game, match: createMatch(checkers, id) };
        case 'hex':
            return { game, match: createMatch(hex, id) };
        case 'reversi':
            return { game, match: createMatch(reversi, id) };
        case 'four-in-a-row':
            return { game, match: createMatch(fourInARow, id) };
        case 'battleship':
            return { game, match: createMatch(navalRules, id) };
    }
}

export function computeRoundTurn(play: RoundMatch, turn: Turn<ApiJsonValue>): RoundMatch {
    const { game, match } = play;
    const { action } = turn;
    switch (game) {
        case 'checkers':
            return isPath(action) ? { game, match: playTurn(checkers, match, { ...turn, action }) } : play;
        case 'hex':
            return Hex.isAction(action) ? { game, match: playTurn(hex, match, { ...turn, action }) } : play;
        case 'reversi':
            return Reversi.isAction(action) ? { game, match: playTurn(reversi, match, { ...turn, action }) } : play;
        case 'four-in-a-row':
            return FourInARow.isAction(action)
                ? { game, match: playTurn(fourInARow, match, { ...turn, action }) }
                : play;
        case 'battleship':
            return battleship.isAction(action)
                ? { game, match: playTurn(navalRules, match, { ...turn, action }) }
                : play;
    }
}
