import { afterEach, describe, expect, it, vi } from 'vitest';

import { drawForDeal } from '@shared/random/draw-for-deal.ts';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('drawForDeal', () => {
    it('gives 32 bits of the cryptographic random source, as a fraction below one', () => {
        const words = [0, 2 ** 31, 2 ** 32 - 1];
        vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
            (array as Uint32Array)[0] = words.shift()!;
            return array;
        });

        expect([drawForDeal(), drawForDeal(), drawForDeal()]).toEqual([0, 0.5, 1 - 2 ** -32]);
    });
});
