export const surfaceEffects = ['Water', 'Lava', 'Lights'] as const;
export const finishes = ['Paint', 'Timber', 'Steel', 'Glass'] as const;
export const colours = [
    '#fff0d6',
    '#ffad3c',
    '#f56726',
    '#cc4144',
    '#ab74ce',
    '#5d83da',
    '#65c7ec',
    '#56e5b4',
    '#398776',
    '#aec263',
    '#90613f',
    '#8e9cad',
    '#455366',
    '#202737',
    '#12151c',
    '#ffffff'
] as const;
export const palette = finishes.flatMap((material) => colours.map((colour) => ({ material, colour })));

export const colourNames = [
    'Cream',
    'Gold',
    'Orange',
    'Red',
    'Violet',
    'Blue',
    'Sky blue',
    'Mint',
    'Pine',
    'Lime',
    'Brown',
    'Silver',
    'Slate',
    'Navy',
    'Charcoal',
    'White'
];

export interface SurfaceFinish {
    readonly effect: typeof surfaceEffects[number] | 'None';
    readonly properties: PaintProperties;
}

export const drawingStyles = [
    'Painted wood',
    'Plush',
    'Ice',
    'Clay',
    'Glass',
    'Metal',
    'Crystal',
    'Paper',
    'Jelly',
    'Magical',
    'Carved wood',
    'Polished',
    'Scales',
    'Fur',
    'Feathers',
    'Flowers',
    'Plates',
    'Stardust'
] as const;
// Player-facing names differ from the style ids stored in drawings.
export const sparkleStyles = {
    Magical: 'Stardust',
    'Full sparkle': 'Magical'
} as const satisfies Record<string, typeof drawingStyles[number]>;

// Down is the unrotated grain, represented by omitting the field.
export const grainDirections = ['Up', 'Right', 'Left'] as const;
export interface PaintProperties {
    readonly grain?: typeof grainDirections[number];
    readonly style?: typeof drawingStyles[number];
    readonly transparency: number;
    readonly gloss: number;
    readonly reflection: number;
}
