import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import type { ReplayedGame } from '../../../public-description.ts';
import { blackHole } from '../../../src/black-hole/black-hole.ts';
import * as Checkers from '../../../src/checkers/checkers.ts';
import * as Chess from '../../../src/chess/chess.ts';
import { chineseCheckers, destinations } from '../../../src/chinese-checkers/chinese-checkers.ts';
import * as FourInARow from '../../../src/four-in-a-row/four-in-a-row.ts';
import * as Go from '../../../src/go/go.ts';
import { canPlace, harborTiles } from '../../../src/harbor-tiles/harbor-tiles.ts';
import { placements } from '../../../src/harbor-tiles/placements.ts';
import * as Hex from '../../../src/hex/hex.ts';
import { hnefatafl } from '../../../src/hnefatafl/hnefatafl.ts';
import * as Hnefatafl from '../../../src/hnefatafl/movement.ts';
import * as Mancala from '../../../src/mancala/mancala.ts';
import * as Morris from '../../../src/morris/morris.ts';
import { legalOrders, nightMarket } from '../../../src/night-market/night-market.ts';
import * as Reversi from '../../../src/reversi/reversi.ts';
import { legalSites, ridgeLines } from '../../../src/ridge-lines/ridge-lines.ts';
import { sites } from '../../../src/ridge-lines/trails.ts';
import * as Shogi from '../../../src/shogi/shogi.ts';
import type { TableRules, TurnState } from '../../../src/table-match.ts';
import * as Xiangqi from '../../../src/xiangqi/xiangqi.ts';

/** One game played by the rules alone, without the move list that the test checks. */
export interface PlayedGame {
    readonly position: TurnState<number>;
    readonly moves: readonly RoomMoveList.Move[];
    /** For each turn, an action of the same game that the rules refuse at that moment, where the game has one. */
    readonly refused: readonly (ApiJsonValue | undefined)[];
}

type PlayRandomly = (seed: number) => PlayedGame;

/** Chance seldom ends a game of Shogi or Hnefatafl, so each game stops here at the latest. */
const longestPlayout = 120;

const toFreeCells = <Cell>(board: readonly Cell[], free: Cell) =>
    board.flatMap((piece, cell) => piece === free ? [cell] : []);

export const randomGames: Readonly<Record<ReplayedGame, PlayRandomly>> = {
    checkers: playRandomly(Checkers.checkers, Checkers.legalTurns, 'path'),
    chess: playRandomly(Chess.chess, (position) => Chess.legalMoves(position).map(({ san }) => san)),
    'four-in-a-row': playRandomly(FourInARow.fourInARow, FourInARow.legalColumns),
    hex: playRandomly(Hex.hex, (position) => [
        ...toFreeCells(position.board, null),
        ...(Hex.isSwapAvailable(position) ? ['swap' as const, 'swap' as const] : [])
    ]),
    hnefatafl: playRandomly(hnefatafl, Hnefatafl.legalTurns),
    mancala: playRandomly(Mancala.mancala, Mancala.legalTurns),
    'nine-mens-morris': playRandomly(Morris.morris, Morris.legalTurns),
    reversi: playRandomly(Reversi.reversi, Reversi.legalMoves),
    shogi: playRandomly(Shogi.shogi, Shogi.legalMoves),
    xiangqi: playRandomly(Xiangqi.xiangqi, Xiangqi.legalMoves),
    'black-hole': playRandomly(blackHole.rules(2), ({ board }) => toFreeCells(board, 0)),
    'chinese-checkers': playRandomly(
        chineseCheckers.rules(2),
        (position) => position.board.flatMap((_, from) => destinations(position, from).map((to) => ({ from, to })))
    ),
    'harbor-tiles': playRandomly(
        harborTiles.rules(2),
        (position) => placements.filter((move) => canPlace(position, position.side, move)).map(({ action }) => action)
    ),
    'night-market': playRandomly(nightMarket.rules(2), legalOrders),
    'ridge-lines': playRandomly(
        ridgeLines.rules(2),
        (position) => legalSites(position).flatMap((site) => [site, site + sites.length])
    ),
    go: playGo('go'),
    'go-13': playGo('go-13'),
    'go-19': playGo('go-19')
};

function playGo(game: 'go' | 'go-13' | 'go-19'): PlayRandomly {
    return playRandomly(Go.definitionFor(game).rules(2), ({ board, passes, history }): readonly Go.Action[] => {
        if (passes < 2) {
            return history.length < board.length ? [...toFreeCells(board, null), 'pass'] : ['pass'];
        }
        const stones = board.flatMap((stone, point) => stone === null ? [] : [point]);
        return history.length < board.length ? [...stones.slice(0, 2), 'resume', 'agree'] : ['agree'];
    });
}

function playRandomly<P extends TurnState<number>, A extends ApiJsonValue>(
    rules: TableRules<P, A>,
    legal: (position: P) => readonly A[],
    turnKey = 'turn'
): PlayRandomly {
    return (seed) => {
        let random = seed;
        const moves: RoomMoveList.Move[] = [];
        const refused: (ApiJsonValue | undefined)[] = [];
        const played: A[] = [];
        let position = rules.initial();
        while (!position.result && moves.length < longestPlayout) {
            const before = position;
            const open = [...legal(before)];
            let next: P | undefined;
            let action: A | undefined;
            while (!next && open.length) {
                random = (random * 48271) % 2147483647;
                [action] = open.splice(random % open.length, 1);
                next = rules.apply(before, action).right;
            }
            if (!next || action === undefined) {
                throw new Error('No legal turn in ' + rules.id);
            }
            const barred = played.find((earlier) => rules.apply(before, earlier).left !== undefined);
            refused.push(barred === undefined ? undefined : { [turnKey]: barred });
            moves.push({
                number: moves.length + 1,
                seat: before.side + 1,
                acceptedAtEpochMs: 1,
                value: { [turnKey]: action }
            });
            played.push(action);
            position = next;
        }
        return { position, moves, refused };
    };
}
