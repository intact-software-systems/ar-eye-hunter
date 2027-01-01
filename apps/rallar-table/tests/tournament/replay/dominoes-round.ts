import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { chooseTurn } from '../../../src/dominoes/choose-turn.ts';
import {
    createDominoes,
    dominoes,
    type Action,
    type Tile
} from '../../../src/dominoes/dominoes.ts';
import type { Seat } from '../../../src/table-match.ts';

interface DominoesRound {
    readonly deal: readonly Tile[];
    readonly turns: readonly { readonly seat: Seat; readonly action: Action; readonly random: number; }[];
}

export function dominoesRound(seed: number): DominoesRound {
    const random = createSeededRandom(seed);
    const rules = createDominoes(random);
    let position = rules.initial();
    const turns = [];
    while (!position.result && turns.length < 70) {
        const seat = position.side;
        const choice = random();
        const action = chooseTurn(dominoes.view(position, seat), 'Easy', choice);
        if (action === undefined) {
            throw new Error('Expected a Dominoes turn');
        }
        turns.push({ seat, action, random: choice });
        position = rules.apply(position, action).right!;
    }
    if (!position.result) {
        throw new Error('Unfinished Dominoes round');
    }
    return { deal: position.deal, turns };
}

export const blockedDominoes = dominoesRound(31);
export const privateDominoesFields = /"hands?"|"stock"|"deal"/;
export const otherDominoesHandsAndStock = /"hands"|"deal"|"stock"/;
