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
import { signalRuns } from '../src/signal-runs/signal-runs.ts';
import { stigespillDefinitions } from '../src/stigespill/stigespill.ts';
import { sugoroku } from '../src/sugoroku/sugoroku.ts';
import type { TurnState } from '../src/table-match.ts';
import { waypoints } from '../src/waypoints/waypoints.ts';
import { wordFerries } from '../src/word-ferries/word-ferries.ts';
import { Referee } from './referee.ts';
import type { VerifiedPlayer } from './verify-player.ts';

function register<P extends TurnState<number>, A, V extends TurnState<number>>(game: PartyGame<P, A, V>) {
    return (player: VerifiedPlayer) => {
        if (player.gameId === game.id && player.version === game.version && game.counts.includes(player.count)) {
            return new Referee(game, player.count, player.owner);
        }
    };
}

const games = [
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

export function createReferee(player: VerifiedPlayer) {
    for (const create of games) {
        const referee = create(player);
        if (referee) {
            return referee;
        }
    }
}
