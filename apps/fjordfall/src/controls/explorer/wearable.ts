import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { colours } from '../../drawing/palette.ts';
import { projectBlocks, resolveDrawingSide } from '../../layers/projection/block-projections.ts';
import { inkBounds } from '../../layers/selection/drawing-selection.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export const wearSlots = [
    'Badge',
    'Helmet',
    'Face',
    'Boots',
    'Wings',
    'Cape',
    'Backpack',
    'Hair',
    'Horns',
    'Tail',
    'Jacket',
    'Fins'
] as const;
export type WearSlot = typeof wearSlots[number];

export interface Wearable {
    readonly fit?: 'Small' | 'Medium';
    readonly width: number;
    readonly height: number;
    readonly inks: readonly number[];
}

const limit = 16;

// Copy only the visible +Z artwork, independent of the direction of travel.
export function fitDrawing(item: WorldObject): Wearable | undefined {
    const view = projectBlocks(item)[resolveDrawingSide(item.forward)];
    const grid = Array<number>(AREA).fill(0);
    view.blocks.forEach((block, i) => {
        if (block >= 0) {
            grid[block % AREA] = (view.inks[i] - 1) % colours.length + 1;
        }
    });
    if (!grid.some(Boolean)) {
        return;
    }
    const crop = inkBounds(grid);
    const scale = Math.min(1, limit / Math.max(crop.width, crop.height));
    const width = Math.max(1, Math.round(crop.width * scale));
    const height = Math.max(1, Math.round(crop.height * scale));
    // Let every painted pixel vote so thin lines between sample centres survive.
    const votes = Array.from({ length: width * height }, () => new Map<number, number>());
    grid.forEach((ink, i) => {
        if (!ink) {
            return;
        }
        const x = Math.floor((i % GRID_SIZE - crop.left + .5) * width / crop.width);
        const y = Math.floor((Math.floor(i / GRID_SIZE) - crop.top + .5) * height / crop.height);
        const cell = votes[y * width + x];
        cell.set(ink, (cell.get(ink) ?? 0) + 1);
    });
    return { width, height, inks: votes.map(dominantInk) };
}

function dominantInk(votes: Map<number, number>) {
    let winner = 0;
    let best = 0;
    for (const [ink, count] of votes) {
        if (count > best) {
            winner = ink;
            best = count;
        }
    }
    return winner;
}

function dimension(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= limit;
}

function isWearable(value: unknown): value is Wearable {
    if (
        !value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype ||
        Object.keys(value).length !== 3 + Number('fit' in value) ||
        ('fit' in value && value.fit !== 'Small' && value.fit !== 'Medium') || !('width' in value) ||
        !('height' in value) || !('inks' in value)
    ) {
        return false;
    }
    const { width, height, inks } = value;
    return dimension(width) && dimension(height) && Array.isArray(inks) && inks.length === width * height &&
        Object.keys(inks).length === inks.length &&
        Array.from(inks).every((ink) => Number.isInteger(ink) && ink >= 0 && ink <= colours.length) &&
        inks.some(Boolean);
}

export function isWear(value: unknown): value is Partial<Record<WearSlot, Wearable>> {
    return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
        !('Cape' in value && 'Backpack' in value) &&
        Object.entries(value).every(([slot, art]) => wearSlots.some((name) => name === slot) && isWearable(art));
}
