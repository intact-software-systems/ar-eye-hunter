import { labels } from '../../src/black-hole/black-hole.ts';
import { toRidgeAction } from '../../src/ridge-lines/ridge-lines.ts';
import { roll } from '../../src/stigespill/stigespill.ts';
import type { Cup } from './cup.ts';

export function toRecordedAction(game: Exclude<Cup['game'], 'mist-patrol' | 'festival-faces'>, move: string) {
    switch (game) {
        case 'ridge-lines': {
            const order = toRidgeAction(move);
            if (order === undefined) {
                throw new TypeError('Invalid ridge order');
            }
            return order;
        }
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
    }
}

export function toRecordedDie(move: string) {
    const face = move.split(' ')[2];
    if (!/^[1-6]$/.test(face)) {
        throw new TypeError('Invalid recorded die');
    }
    return Number(face);
}
