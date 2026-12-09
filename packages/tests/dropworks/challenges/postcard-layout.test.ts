import {
    describe,
    expect,
    it
} from 'vitest';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { resolveChallenge } from '../../../../apps/dropworks/src/challenges/challenge-catalog.ts';
import {
    computeSurpriseBoard,
    resolvePostcardLayout
} from '../../../../apps/dropworks/src/challenges/postcard-layout.ts';
import type { PostcardLayout } from '../../../../apps/dropworks/src/challenges/postcard-layout.ts';

function resolveLayout(key: string): PostcardLayout {
    const layout = resolvePostcardLayout(key);
    if (layout === undefined) {
        throw new Error('Expected a postcard layout for ' + key);
    }
    return layout;
}

describe('Dropworks postcard layouts', () => {
    it('a new postcard always changes the objective and fits the supported layout vocabulary', () => {
        for (const previous of ['drawbridge', 'postcard1-orchard-0', 'postcard1-beacon-11', 'postcard1-belfry-5']) {
            for (let seed = 0; seed < 72; seed++) {
                const key = computeSurpriseBoard(previous, createSeededRandom(seed), '');
                expect(key).toMatch(/^postcard1-(orchard|belfry|beacon)-([0-9]|1[01])$/u);
                expect(resolveChallenge(key)?.kind).toBe('postcard');
                expect(resolvePostcardLayout(key)?.scene).not.toBe(resolvePostcardLayout(previous)?.scene);
            }
        }
    });

    it('a completed postcard steers the next physical layout according to the outcome', () => {
        const outcomes = [
            { key: 'postcard1-orchard-0', solved: 'picked', missed: 'missed' },
            { key: 'postcard1-belfry-3', solved: 'rang', missed: 'silent' },
            { key: 'postcard1-beacon-8', solved: 'lit', missed: 'dark' }
        ];
        for (const { key, solved, missed } of outcomes) {
            expect(Object.keys(resolveChallenge(key)?.results ?? {}).sort()).toEqual([missed, solved].sort());
            for (let seed = 0; seed < 24; seed++) {
                const afterWin = resolveLayout(computeSurpriseBoard(key, createSeededRandom(seed), solved));
                const afterMiss = resolveLayout(computeSurpriseBoard(key, createSeededRandom(seed), missed));
                expect(afterWin.scene).toBe(afterMiss.scene);
                expect(afterWin.lift).toBeGreaterThan(afterMiss.lift);
            }
        }
    });

    it('deals every scene and variant across the whole [0, 1) range of a random draw', () => {
        const lowest = () => 0;
        const highest = () => 1 - Number.EPSILON;
        expect(computeSurpriseBoard('drawbridge', lowest, '')).toBe('postcard1-orchard-0');
        expect(computeSurpriseBoard('drawbridge', highest, '')).toBe('postcard1-beacon-11');
        expect(computeSurpriseBoard('postcard1-orchard-0', lowest, 'picked')).toBe('postcard1-belfry-6');
        expect(computeSurpriseBoard('postcard1-orchard-0', highest, 'picked')).toBe('postcard1-beacon-11');
        expect(computeSurpriseBoard('postcard1-orchard-0', highest, 'missed')).toBe('postcard1-beacon-5');
    });

    it('rejects board keys outside the versioned postcard vocabulary', () => {
        for (const key of ['postcard1-orchard-12', 'postcard1-orchard--1', 'postcard1-garden-0', 'postcard2-orchard-0', 'toString']) {
            expect(resolvePostcardLayout(key)).toBeUndefined();
            expect(resolveChallenge(key)).toBeUndefined();
        }
    });
});
