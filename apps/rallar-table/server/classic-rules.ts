import { hasExactKeys } from '../../../packages/shared/api/exact-object-decoding.ts';

import { createBackgammon } from '../src/backgammon/backgammon.ts';
import * as Backgammon from '../src/backgammon/is-position.ts';
import type { Action, Position } from '../src/backgammon/legal-turns.ts';
import { checkers } from '../src/checkers/checkers.ts';
import { isPath } from '../src/checkers/is-position.ts';
import { chess } from '../src/chess/chess.ts';
import * as Chess from '../src/chess/is-position.ts';
import { fourInARow } from '../src/four-in-a-row/four-in-a-row.ts';
import * as FourInARow from '../src/four-in-a-row/is-position.ts';
import { hex } from '../src/hex/hex.ts';
import * as Hex from '../src/hex/is-position.ts';
import { hnefatafl } from '../src/hnefatafl/hnefatafl.ts';
import * as Hnefatafl from '../src/hnefatafl/is-position.ts';
import * as Mancala from '../src/mancala/is-position.ts';
import { mancala } from '../src/mancala/mancala.ts';
import * as Morris from '../src/morris/is-position.ts';
import { morris } from '../src/morris/morris.ts';
import type { TableDecoder } from '../src/online/table-protocol.ts';
import * as Reversi from '../src/reversi/is-position.ts';
import { reversi } from '../src/reversi/reversi.ts';
import * as Shogi from '../src/shogi/is-position.ts';
import { shogi } from '../src/shogi/shogi.ts';
import type { TableRules, TurnState } from '../src/table-match.ts';
import * as Xiangqi from '../src/xiangqi/is-position.ts';
import { xiangqi } from '../src/xiangqi/xiangqi.ts';

export interface RefereeRules<P extends TurnState, A> {
    readonly rules: TableRules<P, A>;
    readonly isAction: TableDecoder<A>;
}

export const classicRules = {
    checkers: { rules: checkers, isAction: isPath },
    chess: { rules: chess, isAction: Chess.isAction },
    fourInARow: { rules: fourInARow, isAction: FourInARow.isAction },
    hex: { rules: hex, isAction: Hex.isAction },
    hnefatafl: { rules: hnefatafl, isAction: Hnefatafl.isAction },
    mancala: { rules: mancala, isAction: Mancala.isAction },
    morris: { rules: morris, isAction: Morris.isAction },
    reversi: { rules: reversi, isAction: Reversi.isAction },
    shogi: { rules: shogi, isAction: Shogi.isAction },
    xiangqi: { rules: xiangqi, isAction: Xiangqi.isAction }
};

export function createBackgammonRules(roll: () => number): RefereeRules<Position, Action> {
    return { rules: createBackgammon(roll), isAction: isBackgammonTurn };
}

function isBackgammonTurn(value: unknown): value is Action {
    return Backgammon.isAction(value) && value.every((step) => hasExactKeys(step, ['from', 'to', 'die']));
}
