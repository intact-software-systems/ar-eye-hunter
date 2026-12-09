import {
    describe,
    expect,
    it
} from 'vitest';

import { resolveChallenge } from '../../../../apps/dropworks/src/challenges/challenge-catalog.ts';
import type { PostcardChallenge } from '../../../../apps/dropworks/src/challenges/challenge-catalog.ts';
import type { BoardStroke } from '../../../../apps/dropworks/src/drawing/ink.ts';

interface PostcardSolution {
    readonly scene: string;
    readonly success: string;
    readonly line: readonly (readonly [x: number, y: number])[];
}

const solutions: readonly PostcardSolution[] = [
    { scene: 'orchard', success: 'picked', line: [[-3.5, 4.96], [-3.45, 4.67], [-3.26, 4.68], [-3.15, 4.85], [1.65, 3.28]] },
    { scene: 'belfry', success: 'rang', line: [[-2.1, 6.8], [-1.4, 6.7], [-1.4, 6.9], [-2.1, 6.8]] },
    {
        scene: 'beacon',
        success: 'lit',
        line: [[-2.44, 4.65], [-1.85, 4.69], [-2.44, 4.73], [-1.85, 4.77], [-2.44, 4.81], [-1.85, 4.85]]
    }
];

function resolvePostcard(key: string): PostcardChallenge {
    const challenge = resolveChallenge(key);
    if (challenge?.kind !== 'postcard') {
        throw new Error('Expected a postcard challenge for ' + key);
    }
    return challenge;
}

function play(challenge: PostcardChallenge, strokes: readonly BoardStroke[]): string {
    const game = new challenge.World(strokes, challenge.layout);
    for (let tick = 0; tick < 1600 && !game.result; tick++) {
        game.step();
    }
    return game.result;
}

describe('Dropworks postcard worlds', () => {
    for (const { scene, success, line } of solutions) {
        it(scene + ' needs a drawing and accepts a freehand solution in every arrangement', () => {
            for (let variant = 0; variant < 12; variant++) {
                const challenge = resolvePostcard('postcard1-' + scene + '-' + variant);
                const { center, direction, lift } = challenge.layout;
                const points = line.map(([x, y]) => ({ x: center + direction * x, y: y + lift }));
                const empty = play(challenge, []);
                expect(empty, scene + ' arrangement ' + variant).not.toBe('');
                expect(empty, scene + ' arrangement ' + variant).not.toBe(success);
                expect(play(challenge, [{ style: 'paint', points }]), scene + ' arrangement ' + variant).toBe(success);
            }
        });
    }
});
