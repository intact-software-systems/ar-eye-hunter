import { describe, expect, it } from 'vitest';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { drawInteger } from '@shared/random/draw-integer.ts';

const RANGE = 2 ** 32;

/** Answers the given 32-bit draws in turn. */
function createDraws(...draws: readonly number[]): () => number {
    const left = [...draws];
    return () => left.shift()! / RANGE;
}

describe('drawInteger', () => {
    it('gives each value below the bound about as often as the others, and no other', () => {
        const random = createSeededRandom(101);
        const counts = Array<number>(6).fill(0);
        for (let draw = 0; draw < 60_000; draw += 1) {
            counts[drawInteger(6, random)] += 1;
        }
        expect(counts).toHaveLength(6);
        expect(counts.every((count) => Math.abs(count - 10_000) < 400)).toBe(true);
    });

    it('draws again for the few draws that would favour the lowest values', () => {
        // 2^32 is four more than a multiple of six, so its last four draws have no even share.
        expect(drawInteger(6, createDraws(RANGE - 4, RANGE - 1, 3))).toBe(3);
        expect(drawInteger(6, createDraws(RANGE - 5))).toBe(5);
        expect(drawInteger(2, createDraws(RANGE - 1))).toBe(1);
    });
});
