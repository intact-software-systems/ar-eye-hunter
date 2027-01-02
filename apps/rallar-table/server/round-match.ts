import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { hasExactKeys } from '../../../packages/shared/api/exact-object-decoding.ts';

import { stigespillGames, type NightGame } from '../public-description.ts';
import { battleship } from '../src/battleship/battleship.ts';
import { blackHole } from '../src/black-hole/black-hole.ts';
import * as ChineseCheckers from '../src/chinese-checkers/chinese-checkers.ts';
import * as Dominoes from '../src/dominoes/dominoes.ts';
import * as FestivalFaces from '../src/festival-faces/festival-faces.ts';
import { type PublicPositions, type VisibleMatch } from '../src/game-night/round.ts';
import { definitionFor } from '../src/go/go.ts';
import { createHarborTiles, harborTiles } from '../src/harbor-tiles/harbor-tiles.ts';
import * as LanternCase from '../src/lantern-case/lantern-case.ts';
import { createLudo, ludo } from '../src/ludo/ludo.ts';
import * as MistPatrol from '../src/mist-patrol/mist-patrol.ts';
import { createNightMarket, nightMarket } from '../src/night-market/night-market.ts';
import { createRidgeLines, ridgeLines } from '../src/ridge-lines/ridge-lines.ts';
import { rollDie } from '../src/roll-die.ts';
import {
    createSignalRuns,
    signalRuns,
    toView
} from '../src/signal-runs/signal-runs.ts';
import { createStigespill, stigespillDefinitions } from '../src/stigespill/stigespill.ts';
import { createSugoroku, sugoroku } from '../src/sugoroku/sugoroku.ts';
import {
    createMatch,
    playTurn,
    type Match,
    type Seat,
    type Turn,
    type TurnState
} from '../src/table-match.ts';
import * as Waypoints from '../src/waypoints/waypoints.ts';
import * as WordFerries from '../src/word-ferries/word-ferries.ts';
import {
    classicRules,
    createBackgammonRules,
    type RefereeRules
} from './classic-rules.ts';
import type { RoundAccess } from './verify-round.ts';

interface RoundAttendance {
    readonly roster: readonly RoundAccess[];
    readonly players: readonly RoundAccess[];
    readonly capacity: number;
    readonly started: boolean;
    readonly interrupted: boolean;
}

interface RoundSeats {
    readonly roster: readonly RoundAccess[];
    readonly connected: readonly Seat[];
}

interface EventMatch<Game extends NightGame, P extends TurnState> {
    readonly game: Game;
    readonly match: Match<P>;
}

const seats = [0, 1] as const;
const dominoesRules = Dominoes.dominoes.rules(2);
const marbleRules = ChineseCheckers.createChineseCheckers(seats);
const lanternRules = LanternCase.createLanternCase(seats);
const ferryRules = WordFerries.createWordFerries(seats);
const marketRules = createNightMarket(seats);
const waypointRules = Waypoints.createWaypoints(seats);
const festivalRules = FestivalFaces.createFestivalFaces(seats);
const ridgeRules = createRidgeLines(seats);
const harborRules = createHarborTiles(seats);
const patrolRules = MistPatrol.mistPatrol.rules(2);
const signalRules = createSignalRuns(seats);
const navalRules = battleship.rules(2);

export type PublicMatch = {
    [Game in keyof PublicPositions]: EventMatch<Game, PublicPositions[Game]>;
}[keyof PublicPositions];

export type RoundMatch =
    | PublicMatch
    | EventMatch<'dominoes', Dominoes.Position>
    | EventMatch<'lantern-case', LanternCase.Position<Seat>>
    | EventMatch<'word-ferries', WordFerries.Position<Seat>>
    | EventMatch<'waypoints', Waypoints.Position<Seat>>
    | EventMatch<'festival-faces', FestivalFaces.Position<Seat>>
    | EventMatch<'mist-patrol', MistPatrol.Position>
    | EventMatch<'signal-runs', ReturnType<typeof signalRules.initial>>
    | EventMatch<'battleship', ReturnType<typeof navalRules.initial>>;

export function createRoundMatch(game: NightGame, id: string, roll = rollDie): RoundMatch {
    switch (game) {
        case 'dominoes':
            return { game, match: createMatch(dominoesRules, id) };
        case 'lantern-case':
            return { game, match: createMatch(lanternRules, id) };
        case 'word-ferries':
            return { game, match: createMatch(ferryRules, id) };
        case 'waypoints':
            return { game, match: createMatch(waypointRules, id) };
        case 'festival-faces':
            return { game, match: createMatch(festivalRules, id) };
        case 'mist-patrol':
            return { game, match: createMatch(patrolRules, id) };
        case 'signal-runs':
            return { game, match: createMatch(signalRules, id) };
        case 'battleship':
            return { game, match: createMatch(navalRules, id) };
    }
    return createPublicMatch(game, id, roll);
}

function createPublicMatch(game: keyof PublicPositions, id: string, roll: typeof rollDie): PublicMatch {
    switch (game) {
        case 'go':
        case 'go-13':
        case 'go-19':
            return { game, match: createMatch(definitionFor(game).rules(2), id) };
        case 'ludo':
            return { game, match: createMatch(createLudo(seats, roll), id) };
        case 'backgammon':
            return { game, match: createMatch(createBackgammonRules(roll).rules, id) };
        case 'chinese-checkers':
            return { game, match: createMatch(marbleRules, id) };
        case 'night-market':
            return { game, match: createMatch(marketRules, id) };
        case 'ridge-lines':
            return { game, match: createMatch(ridgeRules, id) };
        case 'harbor-tiles':
            return { game, match: createMatch(harborRules, id) };
        case 'sugoroku':
            return { game, match: createMatch(createSugoroku(seats, roll), id) };
        case 'stigespill':
        case 'stigespill-tactical':
            return { game, match: createMatch(createStigespillEventRules(game, roll).rules, id) };
        case 'black-hole':
            return { game, match: createMatch(blackHole.rules(2), id) };
        case 'checkers':
            return { game, match: createMatch(classicRules.checkers.rules, id) };
        case 'xiangqi':
            return { game, match: createMatch(classicRules.xiangqi.rules, id) };
        case 'shogi':
            return { game, match: createMatch(classicRules.shogi.rules, id) };
        case 'chess':
            return { game, match: createMatch(classicRules.chess.rules, id) };
        case 'hex':
            return { game, match: createMatch(classicRules.hex.rules, id) };
        case 'nine-mens-morris':
            return { game, match: createMatch(classicRules.morris.rules, id) };
        case 'mancala':
            return { game, match: createMatch(classicRules.mancala.rules, id) };
        case 'hnefatafl':
            return { game, match: createMatch(classicRules.hnefatafl.rules, id) };
        case 'reversi':
            return { game, match: createMatch(classicRules.reversi.rules, id) };
        case 'four-in-a-row':
            return { game, match: createMatch(classicRules.fourInARow.rules, id) };
    }
}

export function isTimedTurn(play: RoundMatch) {
    if (play.game === 'go' || play.game === 'go-13' || play.game === 'go-19') {
        return play.match.position.passes !== 2;
    }
    return play.game !== 'battleship' || play.match.position.fleets.length === 2;
}

export function isRoundPaused(play: RoundMatch | undefined, connected: readonly Seat[], timed: boolean) {
    if (!play || play.match.result) {
        return false;
    }
    return timed && isTimedTurn(play) ? !connected.includes(play.match.position.side) : connected.length < 2;
}

export function isCurrentSeat(previous: RoundAccess, current: RoundAccess, now: number) {
    if (
        current.groupId !== previous.groupId || current.lobbyId !== previous.lobbyId ||
        current.game !== previous.game || current.occurrence !== previous.occurrence ||
        current.closesAt !== previous.closesAt || current.closesAt <= now ||
        current.principalId !== previous.principalId || current.seatClaim !== previous.seatClaim
    ) {
        return false;
    }
    if (current.kind === 'destination') {
        return previous.kind === 'destination' && current.courtId === previous.courtId && now < current.validUntil;
    }
    return previous.kind === 'court';
}

export function computeRoundSeats(attendance: RoundAttendance): RoundSeats {
    const { players, capacity, started, interrupted } = attendance;
    const roster = !started && !interrupted && players.length === capacity
        ? [...players].sort(compareSeats)
        : attendance.roster;
    const playerSeats = players.map((player) => resolveSeat(roster, player));
    const connected = playerSeats.filter((seat) => seat !== null);
    if (roster.length && capacity === 1) {
        connected.push(1);
    }
    return { roster, connected };
}

function compareSeats(left: RoundAccess, right: RoundAccess) {
    if (
        typeof left.seatClaim === 'number' && typeof right.seatClaim === 'number' && left.seatClaim !== right.seatClaim
    ) {
        return left.seatClaim - right.seatClaim;
    }
    return left.principalId < right.principalId ? -1 : 1;
}

export function resolveSeat(roster: readonly RoundAccess[], access: RoundAccess): Seat | null {
    const seat = roster.findIndex((player) =>
        player.principalId === access.principalId && player.seatClaim === access.seatClaim
    );
    return seat === 0 || seat === 1 ? seat : null;
}

function applyRoundTurn<Game extends NightGame, P extends TurnState, A>(
    play: EventMatch<Game, P>,
    turn: Turn<ApiJsonValue>,
    { rules, isAction }: RefereeRules<P, A>
): EventMatch<Game, P> {
    const { action } = turn;
    if (!isAction(action)) {
        return play;
    }
    const match = playTurn(rules, play.match, { ...turn, action });
    return { game: play.game, match };
}

function isMarbleMove(value: unknown): value is ChineseCheckers.Action {
    return ChineseCheckers.chineseCheckers.isAction(value) && hasExactKeys(value, ['from', 'to']);
}

export function computeRoundTurn(play: RoundMatch, turn: Turn<ApiJsonValue>, roll = rollDie): RoundMatch {
    switch (play.game) {
        case 'dominoes':
            return applyRoundTurn(play, turn, { rules: dominoesRules, isAction: Dominoes.dominoes.isAction });
        case 'lantern-case':
            return applyRoundTurn(play, turn, { rules: lanternRules, isAction: LanternCase.lanternCase.isAction });
        case 'word-ferries':
            return applyRoundTurn(play, turn, { rules: ferryRules, isAction: WordFerries.wordFerries.isAction });
        case 'waypoints':
            return applyRoundTurn(play, turn, { rules: waypointRules, isAction: Waypoints.waypoints.isAction });
        case 'festival-faces':
            return applyRoundTurn(play, turn, { rules: festivalRules, isAction: FestivalFaces.festivalFaces.isAction });
        case 'mist-patrol':
            return applyRoundTurn(play, turn, { rules: patrolRules, isAction: MistPatrol.mistPatrol.isAction });
        case 'signal-runs':
            return applyRoundTurn(play, turn, { rules: signalRules, isAction: signalRuns.isAction });
        case 'battleship':
            return applyRoundTurn(play, turn, { rules: navalRules, isAction: battleship.isAction });
    }
    return computePublicTurn(play, turn, roll);
}

function computePublicTurn(play: PublicMatch, turn: Turn<ApiJsonValue>, roll: typeof rollDie): PublicMatch {
    switch (play.game) {
        case 'go':
        case 'go-13':
        case 'go-19': {
            const game = definitionFor(play.game);
            return applyRoundTurn(play, turn, { rules: game.rules(2), isAction: game.isAction });
        }
        case 'ludo':
            return applyRoundTurn(play, turn, { rules: createLudo(seats, roll), isAction: ludo.isAction });
        case 'backgammon':
            return applyRoundTurn(play, turn, createBackgammonRules(roll));
        case 'chinese-checkers':
            return applyRoundTurn(play, turn, { rules: marbleRules, isAction: isMarbleMove });
        case 'night-market':
            return applyRoundTurn(play, turn, { rules: marketRules, isAction: nightMarket.isAction });
        case 'ridge-lines':
            return applyRoundTurn(play, turn, { rules: ridgeRules, isAction: ridgeLines.isAction });
        case 'harbor-tiles':
            return applyRoundTurn(play, turn, { rules: harborRules, isAction: harborTiles.isAction });
        case 'sugoroku':
            return applyRoundTurn(play, turn, { rules: createSugoroku(seats, roll), isAction: sugoroku.isAction });
        case 'stigespill':
        case 'stigespill-tactical':
            return applyRoundTurn(play, turn, createStigespillEventRules(play.game, roll));
        case 'black-hole':
            return applyRoundTurn(play, turn, { rules: blackHole.rules(2), isAction: blackHole.isAction });
        case 'checkers':
            return applyRoundTurn(play, turn, classicRules.checkers);
        case 'xiangqi':
            return applyRoundTurn(play, turn, classicRules.xiangqi);
        case 'shogi':
            return applyRoundTurn(play, turn, classicRules.shogi);
        case 'chess':
            return applyRoundTurn(play, turn, classicRules.chess);
        case 'hex':
            return applyRoundTurn(play, turn, classicRules.hex);
        case 'nine-mens-morris':
            return applyRoundTurn(play, turn, classicRules.morris);
        case 'mancala':
            return applyRoundTurn(play, turn, classicRules.mancala);
        case 'hnefatafl':
            return applyRoundTurn(play, turn, classicRules.hnefatafl);
        case 'reversi':
            return applyRoundTurn(play, turn, classicRules.reversi);
        case 'four-in-a-row':
            return applyRoundTurn(play, turn, classicRules.fourInARow);
    }
}

export function toVisibleMatch(game: NightGame, play: RoundMatch | undefined, seat: Seat | null): VisibleMatch {
    if (!play) {
        return { game };
    }
    const activeSeat = play.match.result ? null : seat;
    if (play.game === 'dominoes') {
        const { match } = play;
        const position = activeSeat === null
            ? Dominoes.toPublicView(match.position)
            : Dominoes.dominoes.view(match.position, activeSeat);
        return { game: play.game, match: { ...match, position } };
    }
    if (play.game === 'lantern-case') {
        const { match } = play;
        return { game: play.game, match: { ...match, position: LanternCase.toView(match.position, activeSeat) } };
    }
    if (play.game === 'word-ferries') {
        const { match } = play;
        return { game: play.game, match: { ...match, position: WordFerries.toView(match.position, activeSeat) } };
    }
    if (play.game === 'waypoints') {
        const { match } = play;
        return { game: play.game, match: { ...match, position: Waypoints.toView(match.position, activeSeat) } };
    }
    if (play.game === 'festival-faces') {
        const { match } = play;
        return {
            game: play.game,
            match: { ...match, position: FestivalFaces.toView(match.position, activeSeat) }
        };
    }
    if (play.game === 'mist-patrol') {
        const { match } = play;
        return {
            game: play.game,
            match: { ...match, position: MistPatrol.toView(match.position, activeSeat) }
        };
    }
    if (play.game === 'signal-runs') {
        const { match } = play;
        return { game: play.game, match: { ...match, position: toView(match.position, activeSeat) } };
    }
    if (play.game !== 'battleship') {
        return play;
    }
    const { id, history, revision, result } = play.match;
    const view = battleship.view(play.match.position, seat ?? 0);
    const { side, settingUp, shots, incoming } = view;
    const position = seat === null ? { side, settingUp, shots, incoming, result } : view;
    return { game: play.game, match: { id, history, revision, result, position } };
}

function createStigespillEventRules(
    game: 'stigespill' | 'stigespill-tactical',
    roll: typeof rollDie
): RefereeRules<PublicPositions['stigespill'], number> {
    const index = game === 'stigespill' ? 0 : 1;
    return {
        rules: createStigespill(stigespillGames[index], seats, roll),
        isAction: stigespillDefinitions[index].isAction
    };
}
