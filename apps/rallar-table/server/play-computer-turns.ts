import * as Backgammon from '../src/backgammon/choose-turn.ts';
import { battleship } from '../src/battleship/battleship.ts';
import * as Battleship from '../src/battleship/choose-turn.ts';
import * as BlackHole from '../src/black-hole/choose-turn.ts';
import * as Checkers from '../src/checkers/choose-turn.ts';
import * as Chess from '../src/chess/choose-turn.ts';
import * as ChineseCheckers from '../src/chinese-checkers/choose-turn.ts';
import * as Dominoes from '../src/dominoes/choose-turn.ts';
import { dominoes } from '../src/dominoes/dominoes.ts';
import { festivalFaces } from '../src/festival-faces/festival-faces.ts';
import { FestivalPlayer } from '../src/festival-faces/festival-player.ts';
import * as FourInARow from '../src/four-in-a-row/choose-turn.ts';
import * as Go from '../src/go/choose-turn.ts';
import * as HarborTiles from '../src/harbor-tiles/choose-turn.ts';
import * as Hex from '../src/hex/choose-turn.ts';
import * as Hnefatafl from '../src/hnefatafl/choose-turn.ts';
import * as LanternCase from '../src/lantern-case/choose-turn.ts';
import { lanternCase } from '../src/lantern-case/lantern-case.ts';
import * as Ludo from '../src/ludo/choose-turn.ts';
import * as Mancala from '../src/mancala/choose-turn.ts';
import * as MistPatrol from '../src/mist-patrol/choose-turn.ts';
import { mistPatrol } from '../src/mist-patrol/mist-patrol.ts';
import * as Morris from '../src/morris/choose-turn.ts';
import * as NightMarket from '../src/night-market/choose-turn.ts';
import * as Reversi from '../src/reversi/choose-turn.ts';
import * as RidgeLines from '../src/ridge-lines/choose-turn.ts';
import * as Shogi from '../src/shogi/choose-turn.ts';
import * as SignalRuns from '../src/signal-runs/choose-turn.ts';
import { signalRuns } from '../src/signal-runs/signal-runs.ts';
import * as Stigespill from '../src/stigespill/choose-turn.ts';
import * as Sugoroku from '../src/sugoroku/choose-turn.ts';
import * as Waypoints from '../src/waypoints/choose-turn.ts';
import { waypoints } from '../src/waypoints/waypoints.ts';
import * as WordFerries from '../src/word-ferries/choose-turn.ts';
import { wordFerries } from '../src/word-ferries/word-ferries.ts';
import * as Xiangqi from '../src/xiangqi/choose-turn.ts';
import {
    computeRoundTurn,
    type PublicMatch,
    type RoundMatch
} from './round-match.ts';

// A forced pass or bonus sow can give the computer consecutive turns.
export function playComputerTurns(play: RoundMatch, random: () => number): RoundMatch {
    const memory = new FestivalPlayer();
    let current = play;
    while (!current.match.result && current.match.position.side === 1) {
        const action = chooseTurn(current, random, memory);
        if (action === undefined) {
            throw new Error('Computer has no move on its turn');
        }
        const { id, revision } = current.match;
        current = computeRoundTurn(current, { id, revision, seat: 1, action });
        if (current.match.revision === revision) {
            throw new Error('Computer move was rejected by the referee');
        }
    }
    return current;
}

function chooseTurn(play: RoundMatch, random: () => number, memory: FestivalPlayer) {
    switch (play.game) {
        case 'dominoes':
            return Dominoes.chooseTurn(dominoes.view(play.match.position, 1), 'Easy', random());
        case 'lantern-case':
            return LanternCase.chooseTurn(lanternCase.view(play.match.position, 1), 'Easy', random());
        case 'word-ferries':
            return WordFerries.chooseTurn(wordFerries.view(play.match.position, 1), 'Easy', random());
        case 'waypoints':
            return Waypoints.chooseTurn(waypoints.view(play.match.position, 1), 'Easy', random());
        case 'festival-faces':
            return memory.chooseTurn(festivalFaces.view(play.match.position, 1), 'Easy', random());
        case 'mist-patrol':
            return MistPatrol.chooseTurn(mistPatrol.view(play.match.position, 1), 'Easy', random());
        case 'signal-runs':
            return SignalRuns.chooseTurn(signalRuns.view(play.match.position, 1), 'Easy', random());
        case 'battleship':
            return Battleship.chooseTurn(battleship.view(play.match.position, 1), 'Easy', random);
    }
    return choosePublicTurn(play, random());
}

function choosePublicTurn({ game, match }: PublicMatch, random: number) {
    switch (game) {
        case 'go':
        case 'go-13':
        case 'go-19':
            return Go.chooseTurn(match.position, 'Easy', random);
        case 'ludo':
            return Ludo.chooseTurn(match.position, 'Easy', random);
        case 'chinese-checkers':
            return ChineseCheckers.chooseTurn(match.position, 'Easy', random);
        case 'backgammon':
            return Backgammon.chooseTurn(match.position, 'Easy', random);
        case 'night-market':
            return NightMarket.chooseTurn(match.position, 'Easy', random);
        case 'ridge-lines':
            return RidgeLines.chooseTurn(match.position, 'Easy', random);
        case 'harbor-tiles':
            return HarborTiles.chooseTurn(match.position, 'Easy', random);
        case 'sugoroku':
            return Sugoroku.chooseTurn(match.position, 'Easy', random);
        case 'stigespill':
        case 'stigespill-tactical':
            return Stigespill.chooseTurn(match.position, 'Easy', random);
        case 'black-hole':
            return BlackHole.chooseTurn(match.position, 'Easy', random);
        case 'chess':
            return Chess.chooseTurn(match.position, 'Easy', random);
        case 'shogi':
            return Shogi.chooseTurn(match.position, 'Easy', random);
        case 'xiangqi':
            return Xiangqi.chooseTurn(match.position, 'Easy', random);
        case 'checkers':
            return Checkers.chooseTurn(match.position, 'Easy', random);
        case 'hex':
            return Hex.chooseTurn(match.position, 'Easy', random);
        case 'nine-mens-morris':
            return Morris.chooseTurn(match.position, 'Easy', random);
        case 'mancala':
            return Mancala.chooseTurn(match.position, 'Easy', random);
        case 'hnefatafl':
            return Hnefatafl.chooseTurn(match.position, 'Easy', random);
        case 'reversi':
            return Reversi.chooseTurn(match.position, 'Easy', random);
        case 'four-in-a-row':
            return FourInARow.chooseTurn(match.position, 'Easy', random);
    }
}
