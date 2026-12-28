import { composeDrawing, validDrawing, type Drawing } from '../layers/drawing-layers.ts';
import { selectPart } from '../layers/selection/drawing-selection.ts';
import { colours } from './palette.ts';

const [cream, gold, orange, red, violet, blue, sky, mint, pine, lime, brown, silver, slate, navy, charcoal, white] =
    colours;

export const colourThemes = {
    Aurora: [charcoal, violet, sky, mint, white],
    Sunset: [charcoal, red, orange, gold, white],
    Lagoon: [charcoal, pine, blue, sky, white],
    Candy: [charcoal, red, violet, mint, white],
    Forest: [charcoal, brown, pine, lime, white]
} as const;

export type ThemeScope = 'All' | { readonly layer: string; readonly point?: number; };

export interface ThemePreview {
    readonly drawing: Drawing;
    readonly error: string;
}

// Fixed palette in ascending luminance, independent of the order marks appear on the canvas.
const tones = [
    charcoal,
    navy,
    slate,
    brown,
    red,
    pine,
    blue,
    violet,
    orange,
    silver,
    lime,
    sky,
    gold,
    mint,
    cream,
    white
];

export function previewTheme(drawing: Drawing, theme: keyof typeof colourThemes, scope: ThemeScope): ThemePreview {
    const reject = (error: string) => ({ drawing, error });
    const { layers, faceInks, faceFinishes, overrides } = drawing;
    if (faceInks || faceFinishes || (!layers && Object.keys(overrides).length) || !validDrawing(drawing)) {
        return reject('Keep your 3D edits. Try a colour theme on a new drawing.');
    }
    const targets = layers?.filter((layer) =>
        layer.visible && !layer.locked && (scope === 'All' || layer.id === scope.layer)
    );
    if (!targets?.length && (layers || (scope !== 'All' && scope.layer !== ''))) {
        return reject('Choose a visible, unlocked layer.');
    }
    const grids = targets?.map((layer) => layer.grid) ?? [drawing.grid];
    const point = scope === 'All' ? undefined : scope.point;
    const mask = point === undefined ? undefined : selectPart(grids[0], point)?.mask;
    if (point !== undefined && !mask) {
        return reject('Tap a painted part on this layer.');
    }

    const used = new Set<number>();
    for (const grid of grids) {
        grid.forEach((ink, pixel) => {
            if (ink && (!mask || mask[pixel])) {
                used.add((ink - 1) % colours.length);
            }
        });
    }
    if (!used.size) {
        return reject('Draw something first.');
    }
    const replacements = computeSwatches(used, theme);
    if (!replacements.size) {
        return reject('These colours already match. Try another theme.');
    }
    function recolour(grid: readonly number[]) {
        return grid.map((ink, pixel) => {
            const colour = (ink - 1) % colours.length;
            const replacement = replacements.get(colour);
            return replacement === undefined || (mask && !mask[pixel]) ? ink : ink - colour + replacement;
        });
    }
    const next = layers
        ? composeDrawing(
            layers.map((layer) => targets?.includes(layer) ? { ...layer, grid: recolour(layer.grid) } : layer)
        )
        : { ...drawing, grid: recolour(drawing.grid) };
    return { drawing: next, error: '' };
}

function computeSwatches(used: ReadonlySet<number>, theme: keyof typeof colourThemes) {
    const source = tones.filter((tone) => used.has(colours.indexOf(tone)));
    const ramp = colourThemes[theme];
    const replacements = new Map<number, number>();
    const target = source.length === 1 ? [ramp[2]] : computeRamp(source, ramp);
    source.forEach((tone, index) => {
        if (tone !== target[index]) {
            replacements.set(colours.indexOf(tone), colours.indexOf(target[index]));
        }
    });
    return replacements;
}

function computeRamp(source: typeof tones, ramp: readonly typeof colours[number][]) {
    const darkOutline = source[0] === charcoal || source[0] === navy;
    if (source.length === 2 && darkOutline) {
        return [source[0], ramp[2]];
    }
    const available = new Set(ramp);
    // Borrow the drawing's own shades when five swatches would merge distinct markings.
    for (const tone of source) {
        if (available.size >= source.length) {
            break;
        }
        available.add(tone);
    }
    const sorted = tones.filter((tone) => available.has(tone));
    const spare = sorted.length - source.length;
    const first = spare && !darkOutline ? 1 : 0;
    const last = sorted.length - 1 - Number(spare > first && source.at(-1) !== white && source.at(-1) !== cream);
    return source.map((_, i) => sorted[first + Math.round(i * (last - first) / (source.length - 1))]);
}
