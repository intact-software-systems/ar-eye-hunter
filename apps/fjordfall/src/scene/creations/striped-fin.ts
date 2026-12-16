import type { SwimDesign } from '../../world/fjord-world.ts';

export const stripedFin = { asset: 'striped-fin', revision: '1' } as const satisfies Pick<
    NonNullable<SwimDesign['fin']>,
    'asset' | 'revision'
>;

export function isStripedFin(fin: NonNullable<SwimDesign['fin']>) {
    return fin.asset === stripedFin.asset && fin.revision === stripedFin.revision;
}
