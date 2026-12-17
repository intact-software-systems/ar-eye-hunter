import type { BlockGrid } from '../../layers/block-projections.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import { computeFinishOwners, resolveLockedLayer } from '../../materials/finish-area.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { computeStroke } from '../board/stroke.ts';
import { AREA, computeVolume, GRID_SIZE, resolveFaceInk, type Volume } from '../extrusion.ts';
import { visibleSurface } from './block-stroke.ts';
import { intersectProfile } from './profile-intersection.ts';

export interface ProfileGuide extends BlockGrid {
    readonly item: WorldObject;
    readonly side: 'Right' | 'Left';
    readonly mask: readonly number[];
    readonly volume: Volume;
    readonly visible: Volume;
    readonly locked: (block: number) => boolean;
    readonly at: (block: number) => number;
}

export function profileGuide(item: WorldObject, side: ProfileGuide['side'] = 'Right', source?: Drawing): ProfileGuide {
    const volume = computeVolume(item.sketch);
    const visible = visibleSurface(volume, item.parts ?? []);
    const { maxZ, minZ, maxRow, minRow } = volume;
    const width = Math.max(1, maxZ - minZ + 1) + 2;
    const rows = Math.max(1, maxRow - minRow + 1);
    const border = rows <= GRID_SIZE - 2 ? 1 : 0;
    const height = rows + 2 * border;
    const blocks = Array<number>(width * height).fill(-1);
    const right = side === 'Right';
    function at(block: number) {
        const z = Math.floor(block / AREA);
        const y = Math.floor(block % AREA / GRID_SIZE) - minRow + border;
        return y * width + 1 + (right ? maxZ - z : z - minZ);
    }
    visible.cells.forEach((ink, block) => {
        if (ink) {
            const pixel = at(block);
            if (right || blocks[pixel] < 0) {
                blocks[pixel] = block;
            }
        }
    });
    const inks = blocks.map((block) => block < 0 ? 0 : resolveFaceInk(visible, block, right ? 1 : 0));
    const mask = blocks.map((block) => Number(block >= 0));
    const layer = resolveLockedLayer(source);
    const owners = layer && computeFinishOwners(source, item, volume.cells);
    // Prior sculpting may have shifted a locked layer out of its original coordinates.
    const locked = (block: number) => !!layer && (!owners || !!owners[block]?.locked);
    return { width, height, blocks, inks, mask, item, side, at, volume, visible, locked };
}

export function profileStroke(
    guide: ProfileGuide,
    mask: readonly number[],
    edit: { tool: 'Draw' | 'Erase' | 'Fill'; points: readonly number[]; }
) {
    const { width } = guide;
    function index(i: number) {
        return i % width + Math.floor(i / width) * GRID_SIZE;
    }
    if (edit.points.some((i) => !Number.isInteger(i) || i < 0 || i >= mask.length)) {
        return mask.slice();
    }
    const grid = Array<number>(AREA).fill(2);
    mask.forEach((value, i) => grid[index(i)] = value);
    const next = computeStroke(grid, {
        tool: edit.tool === 'Fill' ? 'Fill' : 'Pencil',
        points: edit.points.map(index),
        ink: edit.tool === 'Erase' ? 0 : 1
    });
    return mask.map((_, i) => next[index(i)]);
}

export function roofProfile({ width, mask, volume }: ProfileGuide) {
    const rows = volume.maxRow - volume.minRow + 1;
    const roof = Math.ceil(rows / 3);
    const inset = Math.floor((width - 2) / 3);
    return mask.map((value, i) => {
        const row = Math.floor(i / width) - (rows <= GRID_SIZE - 2 ? 1 : 0);
        const trim = Math.ceil(inset * (1 - row / roof));
        const x = i % width;
        return x <= trim || x >= width - trim - 1 ? 0 : value;
    });
}

export function computeProfile(guide: ProfileGuide, mask: readonly number[]) {
    const { item } = guide;
    if (!guide.mask.some(Boolean)) {
        return { item, error: 'Draw a side first.', conflicts: [], lost: [] };
    }
    if (mask.length !== guide.mask.length || guide.mask.some((_, i) => mask[i] !== 0 && mask[i] !== 1)) {
        return { item, error: 'Restore the guide and try again.', conflicts: [], lost: [] };
    }
    const conflicts = mask.flatMap((value, i) => value && !guide.mask[i] ? [i] : []);
    if (conflicts.length) {
        return {
            item,
            error: 'Erase marks outside the guide. For a wider shape, increase Depth first.',
            conflicts,
            lost: []
        };
    }
    return intersectProfile(guide, mask);
}
