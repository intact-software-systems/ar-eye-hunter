import { labels } from '../../src/black-hole/black-hole.ts';
import { toHexAction } from '../../src/hex/is-position.ts';
import { toMarketAction } from '../../src/night-market/night-market.ts';
import { toRidgeAction } from '../../src/ridge-lines/ridge-lines.ts';
import { roll } from '../../src/stigespill/stigespill.ts';
import { toWaypointAction } from '../../src/waypoints/waypoints.ts';
import { toFerryAction } from '../../src/word-ferries/word-ferries.ts';
import type { RoundMatch } from '../round-match.ts';

export function toRecordedAction(play: RoundMatch, move: string) {
    switch (play.game) {
        case 'hex':
            return recordedChoice(toHexAction(move, play.match.position));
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
        case 'sugoroku': {
            const [, verb, route] = move.split(' ');
            if (verb === 'rolled') {
                return 'roll';
            }
            if (verb === 'took' && (route === 'River' || route === 'Ridge')) {
                return route.toLowerCase();
            }
            throw new TypeError('Invalid Sugoroku move');
        }
        case 'stigespill':
        case 'stigespill-tactical': {
            const [, verb, number] = move.split(' ');
            if (verb === 'rolled') {
                return roll;
            }
            if (verb === 'pawn' && (number === '1' || number === '2')) {
                return Number(number) - 1;
            }
            throw new TypeError('Invalid Stigespill move');
        }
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

function recordedChoice(action: string | number | undefined) {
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
