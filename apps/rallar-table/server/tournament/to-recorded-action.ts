import type { ApiJsonObject, ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import type { goGames } from '../../public-description.ts';
import { toBackgammonAction, toBackgammonRolls } from '../../src/backgammon/is-position.ts';
import { labels } from '../../src/black-hole/black-hole.ts';
import { holes } from '../../src/chinese-checkers/star.ts';
import * as Dominoes from '../../src/dominoes/dominoes.ts';
import {
    definitionFor,
    type Action,
    type Position
} from '../../src/go/go.ts';
import { resolveGrid } from '../../src/go/stones.ts';
import { toHexAction } from '../../src/hex/is-position.ts';
import { toHnefataflAction } from '../../src/hnefatafl/is-position.ts';
import * as Ludo from '../../src/ludo/ludo.ts';
import { toMancalaAction } from '../../src/mancala/is-position.ts';
import { legalTurns, morris } from '../../src/morris/morris.ts';
import { toMarketAction } from '../../src/night-market/night-market.ts';
import { toRidgeAction } from '../../src/ridge-lines/ridge-lines.ts';
import { isDie } from '../../src/roll-die.ts';
import { roll } from '../../src/stigespill/stigespill.ts';
import { toWaypointAction } from '../../src/waypoints/waypoints.ts';
import { toFerryAction } from '../../src/word-ferries/word-ferries.ts';
import type { RoundMatch } from '../round-match.ts';

const dominoesRules = Dominoes.dominoes.rules(2);
const ludoRules = Ludo.ludo.rules(2);

export function toRecordedAction(play: RoundMatch, move: string): ApiJsonValue {
    switch (play.game) {
        case 'dominoes':
            return toDominoesAction(play.match.position, move);
        case 'go':
        case 'go-13':
        case 'go-19':
            return toGoAction(play.game, play.match.position, move);
        case 'ludo': {
            const { position } = play.match;
            const pawn = Ludo.legalTurns(position).find((choice) => ludoRules.describe(choice, position) === move);
            return recordedChoice(pawn);
        }
        case 'backgammon':
            return recordedChoice(toBackgammonAction(move, play.match.position));
        case 'chinese-checkers':
            return toMarbleAction(move);
        case 'hex':
            return recordedChoice(toHexAction(move, play.match.position));
        case 'nine-mens-morris': {
            const { position } = play.match;
            return recordedChoice(legalTurns(position).find((turn) => morris.describe(turn, position) === move));
        }
        case 'mancala':
            return recordedChoice(toMancalaAction(move, play.match.position));
        case 'hnefatafl':
            return recordedChoice(toHnefataflAction(move, play.match.position));
        case 'chess':
        case 'shogi':
        case 'xiangqi':
        case 'reversi':
            return move;
        case 'word-ferries':
            return recordedChoice(toFerryAction(move));
        case 'night-market':
            return recordedChoice(toMarketAction(move));
        case 'waypoints':
            return recordedChoice(toWaypointAction(move));
        case 'ridge-lines':
            return recordedChoice(toRidgeAction(move));
        case 'signal-runs':
            return toSignalAction(move);
        case 'harbor-tiles':
            return move.split(' · ')[1];
        case 'sugoroku':
        case 'stigespill':
        case 'stigespill-tactical':
            return toRaceAction(play.game, move);
        case 'black-hole':
            return labels.indexOf(move.split(' · ')[1]);
        case 'checkers':
            return move.split('–');
        case 'four-in-a-row':
            return Number(move) - 1;
        default:
            throw new TypeError('No public move for this game');
    }
}

function toGoAction(game: typeof goGames[number]['id'], position: Position, move: string) {
    const rules = definitionFor(game).rules(2);
    const actions: readonly Action[] = ['pass', 'agree', 'resume', ...resolveGrid(position.board).points];
    return recordedChoice(actions.find((action) => rules.describe(action, position) === move));
}

function toDominoesAction(position: Dominoes.Position, move: string) {
    const turns = Dominoes.legalTurns(Dominoes.dominoes.view(position, position.side));
    return recordedChoice(turns.find((turn) => dominoesRules.describe(turn, position) === move));
}

function toSignalAction(move: string) {
    if (move.endsWith(' drew a tile')) {
        return 'draw';
    }
    if (move.endsWith(' passed')) {
        return 'pass';
    }
    return move.split(' · ')[1]?.split(' / ') ?? [];
}

function recordedChoice(action: ApiJsonValue | undefined): ApiJsonValue {
    if (action === undefined) {
        throw new TypeError('Invalid recorded choice');
    }
    return action;
}

// Each move records the roll it spent. The final pending roll belongs to the active position.
export function toRecordedDice(game: RoundMatch['game'], position: ApiJsonObject, history: readonly string[]) {
    if (game === 'ludo') {
        const faces = history.map((move) => Number(move.split(' ')[1]));
        if (!faces.every(isDie) || !isDie(position.die)) {
            throw new TypeError('Invalid Ludo die');
        }
        return [...faces, position.die];
    }
    if (game === 'backgammon') {
        const rolls = toBackgammonRolls(history, position.dice);
        if (!rolls) {
            throw new TypeError('Invalid Backgammon dice');
        }
        return rolls.flat();
    }
}

export function toRecordedDie(move: string) {
    const face = move.split(' ')[2];
    if (!/^[1-6]$/.test(face)) {
        throw new TypeError('Invalid recorded die');
    }
    return Number(face);
}

function toRaceAction(game: 'sugoroku' | 'stigespill' | 'stigespill-tactical', move: string) {
    const [, verb, choice] = move.split(' ');
    if (game === 'sugoroku') {
        if (verb === 'rolled') {
            return 'roll';
        }
        if (verb === 'took' && (choice === 'River' || choice === 'Ridge')) {
            return choice.toLowerCase();
        }
        throw new TypeError('Invalid Sugoroku move');
    }
    if (verb === 'rolled') {
        return roll;
    }
    if (verb === 'pawn' && (choice === '1' || choice === '2')) {
        return Number(choice) - 1;
    }
    throw new TypeError('Invalid Stigespill move');
}

function toMarbleAction(move: string): ApiJsonObject {
    const [, , from, , to] = move.split(' ');
    return {
        from: holes.findIndex((hole) => hole.label === from),
        to: holes.findIndex((hole) => hole.label === to)
    };
}
