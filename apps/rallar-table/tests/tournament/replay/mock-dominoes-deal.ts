import { vi } from 'vitest';

import * as shuffle from '@shared/random/compute-shuffled-order.ts';

import type { Tile } from '../../../src/dominoes/dominoes.ts';

export function mockDominoesDeal(deal: readonly Tile[]) {
    return vi.spyOn(shuffle, 'computeShuffledOrder').mockReturnValueOnce(deal);
}
