import type { ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import { labels } from '../../src/black-hole/black-hole.ts';
import { toHexAction } from '../../src/hex/is-position.ts';
import { toHnefataflAction } from '../../src/hnefatafl/is-position.ts';
import { toMancalaAction } from '../../src/mancala/is-position.ts';
import { legalTurns, morris } from '../../src/morris/morris.ts';
import { toMarketAction } from '../../src/night-market/night-market.ts';
import { toRidgeAction } from '../../src/ridge-lines/ridge-lines.ts';
import { roll } from '../../src/stigespill/stigespill.ts';
import { toWaypointAction } from '../../src/waypoints/waypoints.ts';
import { toFerryAction } from '../../src/word-ferries/word-ferries.ts';
import type { RoundMatch } from '../round-match.ts';

export function toRecordedAction(play: RoundMatch, move: string): ApiJsonValue {
    switch (play.game) {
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
            if (move.endsWith(' drew a tile')) {
                return 'draw';
            }
            if (move.endsWith(' passed')) {
                return 'pass';
            }
            return move.split(' · ')[1]?.split(' / ') ?? [];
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

function recordedChoice(action: ApiJsonValue | undefined): ApiJsonValue {
    if (action === undefined) {
        throw new TypeError('Invalid recorded choice');
    }
    return action;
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
