import type { Drawing } from '../../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../../layers/locked-drawing-blocks.ts';
import type { BlockGrid } from '../../layers/projection/block-projections.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { computeStroke } from '../board/stroke.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    resolveFaceInk,
    type Volume
} from '../extrusion.ts';
import { visibleSurface } from './block-stroke.ts';
import { intersectProfile } from './intersect-profile.ts';
import { strokeProfileWidth } from './stroke-profile-width.ts';

export interface ProfileGuide extends BlockGrid {
    readonly item: WorldObject;
    readonly side: 'Right' | 'Left' | 'Top';
    readonly mask: readonly number[];
    readonly volume: Volume;
    readonly visible: Volume;
    readonly locked: (block: number) => boolean;
    readonly at: (block: number) => number;
}

export function profileGuide(item: WorldObject, side: ProfileGuide['side'] = 'Right', source?: Drawing): ProfileGuide {
    const volume = computeVolume(item.sketch);
    const visible = visibleSurface(volume, item.parts ?? []);
    const { maxZ, minZ, maxRow, minRow, minX, maxX } = volume;
    const top = side === 'Top';
    const depth = Math.max(1, maxZ - minZ + 1) + 2;
    const span = Math.max(1, top ? maxX - minX + 1 : maxRow - minRow + 1);
    const border = span <= GRID_SIZE - 2 ? 1 : 0;
    const extent = span + 2 * border;
    const [width, height] = top ? [extent, depth] : [depth, extent];
    const blocks = Array<number>(width * height).fill(-1);
    const right = side === 'Right';
    function at(block: number) {
        const z = Math.floor(block / AREA);
        if (top) {
            return (z - minZ + 1) * width + block % GRID_SIZE - minX + border;
        }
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
    const face = { Left: 0, Right: 1, Top: 2 }[side];
    const inks = blocks.map((block) => block < 0 ? 0 : resolveFaceInk(visible, block, face));
    const mask = blocks.map((block) => Number(block >= 0));
    const locked = lockedDrawingBlocks(source, item, volume.cells);
    return { width, height, blocks, inks, mask, item, side, at, volume, visible, locked };
}

export interface ProfileStencil {
    readonly mask: readonly number[];
    readonly untrimmed: readonly number[];
}

export function profileStencil(mask: readonly number[]): ProfileStencil {
    return { mask, untrimmed: mask };
}

export function mirrorStencil(stencil: ProfileStencil, width: number): ProfileStencil {
    function mirror(mask: readonly number[]) {
        return mask.map((_, i) => mask[i + width - 1 - 2 * (i % width)]);
    }
    return { mask: mirror(stencil.mask), untrimmed: mirror(stencil.untrimmed) };
}

export function profileStroke(
    guide: ProfileGuide,
    stencil: ProfileStencil,
    edit: { tool: 'Draw' | 'Erase' | 'Fill' | 'Width'; points: readonly number[]; }
): ProfileStencil {
    const { mask, untrimmed } = stencil;
    const { width } = guide;
    function index(i: number) {
        return i % width + Math.floor(i / width) * GRID_SIZE;
    }
    if (
        mask.length !== guide.mask.length || edit.points.some((i) => !Number.isInteger(i) || i < 0 || i >= mask.length)
    ) {
        return stencil;
    }
    if (edit.tool === 'Width') {
        return { mask: strokeProfileWidth(guide, stencil, edit.points), untrimmed };
    }
    const grid = Array<number>(AREA).fill(2);
    mask.forEach((value, i) => grid[index(i)] = value);
    const next = computeStroke(grid, {
        tool: edit.tool === 'Fill' ? 'Fill' : 'Pencil',
        points: edit.points.map(index),
        ink: edit.tool === 'Erase' ? 0 : 1
    });
    const painted = mask.map((_, i) => next[index(i)]);
    // Freehand edits affect visible pixels without baking in temporary Width trims.
    return { mask: painted, untrimmed: painted.map((value, i) => value === mask[i] ? untrimmed[i] : value) };
}

export function bowProfile({ width, height, mask, volume }: ProfileGuide, end: 'left' | 'right') {
    const span = volume.maxX - volume.minX + 1;
    const border = (width - span) / 2;
    return mask.map((ink, i) => {
        const x = i % width;
        const distance = (end === 'left' ? x : width - x - 1) - border;
        const radius = Math.max(1, (height - 2) / 2 * Math.min(1, 2 * distance / span));
        return Math.abs(Math.floor(i / width) + .5 - height / 2) <= radius ? ink : 0;
    });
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

export interface ProfileComputed {
    readonly item: WorldObject;
    readonly error: string;
    readonly conflicts: readonly number[];
    readonly lost: readonly number[];
    readonly narrowed?: ReadonlySet<number>;
}

export interface ProfileCut {
    readonly guide: ProfileGuide;
    readonly mask: readonly number[];
}

export function computeProfile(guide: ProfileGuide, mask: readonly number[], other?: ProfileCut): ProfileComputed {
    const error = checkMask(guide, mask);
    if (error) {
        return error;
    }
    if (other && (other.guide.item !== guide.item || checkMask(other.guide, other.mask))) {
        const face = other.guide.side === 'Top' ? 'Top' : 'front end';
        return {
            item: guide.item,
            error: 'Check the ' + face + ' guide for marks outside the shape.',
            conflicts: [],
            lost: []
        };
    }
    return intersectProfile(guide, mask, other);
}

function checkMask(guide: ProfileGuide, mask: readonly number[]): ProfileComputed | undefined {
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
}
