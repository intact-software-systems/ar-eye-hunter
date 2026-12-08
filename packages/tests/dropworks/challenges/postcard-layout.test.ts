import {
    describe,
    expect,
    it
} from 'vitest';

import { resolveChallenge } from '../../../../apps/dropworks/src/challenges/challenge-catalog.ts';
import {
    computeSurpriseBoard,
    resolvePostcardLayout
} from '../../../../apps/dropworks/src/challenges/postcard-layout.ts';

describe('Dropworks postcard layouts', () => {
    it('a new postcard always changes the objective and fits the supported layout vocabulary', () => {
        for (const previous of ['drawbridge', 'postcard1-orchard-0', 'postcard1-beacon-11', 'postcard1-belfry-5']) {
            for (let seed = 0; seed < 72; seed++) {
                const key = computeSurpriseBoard(previous, seed, '');
                expect(key).toMatch(/^postcard1-(orchard|belfry|beacon)-([0-9]|1[01])$/u);
                expect(resolveChallenge(key)?.kind).toBe('postcard');
                expect(resolvePostcardLayout(key)?.scene).not.toBe(resolvePostcardLayout(previous)?.scene);
            }
        }
    });

    it('a completed postcard steers the next physical layout according to the outcome', () => {
        for (let entropy = 0; entropy < 24; entropy++) {
            const afterWin = resolvePostcardLayout(computeSurpriseBoard('postcard1-orchard-0', entropy, 'picked'));
            const afterMiss = resolvePostcardLayout(computeSurpriseBoard('postcard1-orchard-0', entropy, 'missed'));
            expect(afterWin?.scene).toBe(afterMiss?.scene);
            expect(afterWin!.lift).toBeGreaterThan(afterMiss!.lift);
        }
    });

    it('rejects board keys outside the versioned postcard vocabulary', () => {
        for (const key of ['postcard1-orchard-12', 'postcard1-orchard--1', 'postcard1-garden-0', 'postcard2-orchard-0', 'toString']) {
            expect(resolvePostcardLayout(key)).toBeUndefined();
            expect(resolveChallenge(key)).toBeUndefined();
        }
    });
});
