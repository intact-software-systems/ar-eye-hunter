import * as Backgammon from '../backgammon/backgammon.ts';
import { battleship } from '../battleship/battleship.ts';
import * as BlackHole from '../black-hole/black-hole.ts';
import * as Checkers from '../checkers/checkers.ts';
import * as Chess from '../chess/chess.ts';
import { chineseCheckers } from '../chinese-checkers/chinese-checkers.ts';
import { dominoes } from '../dominoes/dominoes.ts';
import * as FourInARow from '../four-in-a-row/four-in-a-row.ts';
import * as Go from '../go/go.ts';
import * as HarborTiles from '../harbor-tiles/harbor-tiles.ts';
import * as Hex from '../hex/hex.ts';
import * as Hnefatafl from '../hnefatafl/hnefatafl.ts';
import { ludo } from '../ludo/ludo.ts';
import * as Mancala from '../mancala/mancala.ts';
import * as MistPatrol from '../mist-patrol/mist-patrol.ts';
import * as Morris from '../morris/morris.ts';
import { seatColours } from '../party/seat-colours.ts';
import * as Reversi from '../reversi/reversi.ts';
import * as Shogi from '../shogi/shogi.ts';
import * as SignalRuns from '../signal-runs/signal-runs.ts';
import * as Stigespill from '../stigespill/stigespill.ts';
import * as Sugoroku from '../sugoroku/sugoroku.ts';
import * as Xiangqi from '../xiangqi/xiangqi.ts';
import type { RoundView } from './round.ts';

const sides = {
    dominoes: dominoes.colours(2),
    ludo: ludo.colours(2),
    backgammon: Backgammon.colours,
    'chinese-checkers': chineseCheckers.colours(2),
    'lantern-case': seatColours,
    'word-ferries': seatColours,
    'night-market': seatColours,
    waypoints: seatColours,
    'festival-faces': seatColours,
    'ridge-lines': seatColours,
    'mist-patrol': MistPatrol.colours,
    'signal-runs': SignalRuns.colours,
    'harbor-tiles': HarborTiles.colours,
    sugoroku: Sugoroku.colours,
    stigespill: Stigespill.colours,
    'stigespill-tactical': Stigespill.colours,
    'black-hole': BlackHole.colours,
    checkers: Checkers.colours,
    xiangqi: Xiangqi.colours,
    shogi: Shogi.colours,
    chess: Chess.colours,
    battleship: battleship.colours(2),
    go: Go.colours,
    'go-13': Go.colours,
    'go-19': Go.colours,
    hex: Hex.colours,
    'nine-mens-morris': Morris.colours,
    mancala: Mancala.colours,
    hnefatafl: Hnefatafl.colours,
    reversi: Reversi.colours,
    'four-in-a-row': FourInARow.colours
};

export function turnLabel({ game, seat, match, paused, interrupted }: RoundView) {
    if (interrupted) {
        return 'Round interrupted · no winner';
    }
    if (!match) {
        return 'Waiting for opponent';
    }
    const winner = match.result?.winner;
    if (winner === 'draw') {
        return 'Draw';
    }
    if (winner !== undefined && seat === null) {
        return sides[game][winner] + ' won';
    }
    if (winner !== undefined) {
        return seat === winner ? 'You won' : 'You lost';
    }
    if (paused) {
        return 'Waiting for reconnect…';
    }
    if (seat === null) {
        return sides[game][match.position.side] + ' to move';
    }
    return seat === match.position.side ? 'Your turn' : 'Opponent’s turn';
}

export function playerLabel(view: RoundView | undefined) {
    return view?.seat != null ? 'You · ' + sides[view.game][view.seat] : 'Player';
}
