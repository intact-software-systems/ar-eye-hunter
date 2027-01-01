import { battleship } from '../src/battleship/battleship.ts';
import { blackHole } from '../src/black-hole/black-hole.ts';
import { chineseCheckers } from '../src/chinese-checkers/chinese-checkers.ts';
import { dominoes } from '../src/dominoes/dominoes.ts';
import { festivalFaces } from '../src/festival-faces/festival-faces.ts';
import { goDefinitions } from '../src/go/go.ts';
import { harborTiles } from '../src/harbor-tiles/harbor-tiles.ts';
import { lanternCase } from '../src/lantern-case/lantern-case.ts';
import { ludo } from '../src/ludo/ludo.ts';
import { mistPatrol } from '../src/mist-patrol/mist-patrol.ts';
import { nightMarket } from '../src/night-market/night-market.ts';
import type { PartyGame } from '../src/party/party-game.ts';
import { ridgeLines } from '../src/ridge-lines/ridge-lines.ts';
import { rollDie } from '../src/roll-die.ts';
import { signalRuns } from '../src/signal-runs/signal-runs.ts';
import { stigespillDefinitions } from '../src/stigespill/stigespill.ts';
import { sugoroku } from '../src/sugoroku/sugoroku.ts';
import type { TurnState } from '../src/table-match.ts';
import { waypoints } from '../src/waypoints/waypoints.ts';
import { wordFerries } from '../src/word-ferries/word-ferries.ts';
import {
    classicRules,
    createBackgammonRules,
    type RefereeRules
} from './classic-rules.ts';
import { Referee } from './referee.ts';
import type { VerifiedPlayer } from './verify-player.ts';

type RefereeAdmission = Pick<VerifiedPlayer, 'owner' | 'gameId' | 'version' | 'count'>;

function registerClassic<P extends TurnState, A>({ rules, isAction }: RefereeRules<P, A>) {
    return register({
        id: rules.id,
        version: rules.version,
        counts: [2],
        rules: () => rules,
        isAction,
        view: (position: P) => position
    });
}

function register<P extends TurnState<number>, A, V extends TurnState<number>>(
    game: Omit<PartyGame<P, A, V>, 'colours'>
) {
    return (player: RefereeAdmission) => {
        if (player.gameId === game.id && player.version === game.version && game.counts.includes(player.count)) {
            return new Referee(game, player.count, player.owner);
        }
    };
}

const games = [
    registerClassic(classicRules.checkers),
    registerClassic(classicRules.chess),
    registerClassic(classicRules.fourInARow),
    registerClassic(classicRules.hex),
    registerClassic(classicRules.hnefatafl),
    registerClassic(classicRules.mancala),
    registerClassic(classicRules.morris),
    registerClassic(classicRules.reversi),
    registerClassic(classicRules.shogi),
    registerClassic(classicRules.xiangqi),
    registerClassic(createBackgammonRules(() => rollDie())),
    register(ludo),
    register(mistPatrol),
    register(festivalFaces),
    register(ridgeLines),
    register(nightMarket),
    register(waypoints),
    register(lanternCase),
    register(wordFerries),
    register(signalRuns),
    register(harborTiles),
    register(sugoroku),
    ...stigespillDefinitions.map(register),
    register(chineseCheckers),
    register(battleship),
    register(blackHole),
    register(dominoes),
    ...goDefinitions.map(register)
];

export function createReferee(player: RefereeAdmission) {
    for (const create of games) {
        const referee = create(player);
        if (referee) {
            return referee;
        }
    }
}
