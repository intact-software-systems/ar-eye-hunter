import type { Terrain } from './landscapes.ts';

const neighbours = {
    Fjordfall: 'Pip',
    Archipelago: 'Skim',
    Highlands: 'Tumble',
    Snowlands: 'Glim',
    Grasslands: 'Bramble',
    'Sky Islands': 'Kite',
    'Blank world': undefined
} as const satisfies Record<Terrain['landscape'], string | undefined>;

export type ResidentName = NonNullable<typeof neighbours[keyof typeof neighbours]>;

export function residentFor(terrain: Terrain | undefined) {
    return terrain && !terrain.generation ? neighbours[terrain.landscape] : undefined;
}

export const demonstrations: Record<ResidentName, string> = {
    Pip: 'Two eyes and a shy glance. Pip watches a butterfly, then peeks away when you get close.',
    Skim: 'A flick of the fin! Skim swims up for a snack, then rests. Give your drawing a fin and a place to swim.',
    Tumble: 'Watch Tumble spring up the rocks. Make your drawing hop along its own path.',
    Glim: 'Glim shakes off the snow and glows. Make your drawing light up when a friend comes close.',
    Bramble:
        'Bramble lifts a tiny apple cart. Give your drawing wheels, then pick it up and carry it just like Bramble.',
    Kite: 'Kite rolls along, spreads two wings and takes off. Drive your drawing and fly it too.'
};
