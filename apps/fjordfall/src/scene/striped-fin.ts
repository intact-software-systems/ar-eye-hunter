import type { SwimDesign } from '../world/fjord-world.ts';

export const stripedFin = { asset: 'striped-fin', revision: '1' } as const satisfies Pick<
    NonNullable<SwimDesign['fin']>,
    'asset' | 'revision'
>;
