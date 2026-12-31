import { computeShuffledOrder } from '../../../../packages/shared/random/compute-shuffled-order.ts';
import { createSeededRandom } from '../../../../packages/shared/random/create-seeded-random.ts';

import type { Difficulty } from '../computer-match.tsx';
import {
    squares,
    type Action,
    type Mask,
    type View
} from './festival-faces.ts';

const recall: Record<Difficulty, number> = { Beginner: 0, Easy: 1, Medium: 2, Hard: 3, Expert: 5 };

export class FestivalPlayer {
    private memory: Mask = [];

    chooseTurn(view: View, level: Difficulty, random: number): Action | undefined {
        if (view.preview) {
            this.memory = view.preview.slice(0, recall[level]);
            return 'hide';
        }
        if (!view.placing) {
            return;
        }
        const remembered = this.memory;
        this.memory = [];
        const remaining = squares.filter((cell) => !remembered.includes(cell));
        const guesses = computeShuffledOrder(remaining, createSeededRandom(Math.floor(random * 4294967296)));
        return [...remembered, ...guesses.slice(0, 5 - remembered.length)];
    }
}
