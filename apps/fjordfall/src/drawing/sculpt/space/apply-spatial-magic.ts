import type { WorldObject } from '../../../world/fjord-world.ts';
import {
    adjacentCell,
    AREA,
    MAX_DEPTH
} from '../../extrusion.ts';
import { applyShape } from '../apply-shape.ts';
import { reflect } from '../reflected-blocks.ts';
import type { SpaceDrawing } from './space-guide.ts';

export const spatialMagic = ['Smooth', 'Round', 'Sharpen', 'Symmetry'] as const;
export type SpatialMagic = typeof spatialMagic[number];

interface Relief {
    readonly cells: Uint8Array;
    readonly block: number;
    readonly outward: number;
    readonly action: Exclude<SpatialMagic, 'Symmetry'>;
}

interface SurfaceChange {
    readonly target: number;
    readonly ink: number;
}

const unchanged = {
    Smooth: 'No uneven corners or dents to smooth.',
    Round: 'No thick edges to round.',
    Sharpen: 'No room to raise the edges.',
    Symmetry: 'Both sides already match in shape.'
};

export function applySpatialMagic(drawing: SpaceDrawing, action: SpatialMagic): WorldObject | string {
    if (action === 'Symmetry') {
        return mirrorWidth(drawing);
    }
    const { item, volume, protectedBlock } = drawing;
    const { cells } = volume;
    const next = new Uint8Array(AREA * MAX_DEPTH);
    next.set(cells);
    let depth = item.sketch.depth;
    let skipped = '';
    for (const [block, ink] of cells.entries()) {
        if (!ink) {
            continue;
        }
        for (const outward of [AREA, -AREA]) {
            const change = computeRelief({ cells, block, outward, action });
            if (!change) {
                continue;
            }
            const issue = protectedBlock(block) || protectedNeighbour(drawing, change.target);
            if (issue) {
                skipped = issue;
                continue;
            }
            next[change.target] = change.ink;
            depth = Math.max(depth, Math.floor(change.target / AREA) + 1);
        }
    }
    const result = applyShape(drawing, next.subarray(0, depth * AREA));
    return result.error || (result.item === item ? skipped || unchanged[action] : result.item);
}

function mirrorWidth(drawing: SpaceDrawing) {
    const { item, volume, protectedBlock } = drawing;
    const next = volume.cells.slice();
    for (const [block, ink] of volume.cells.entries()) {
        if (!ink) {
            continue;
        }
        const opposite = reflect(block, 'Width', volume);
        if (next[opposite]) {
            continue;
        }
        const issue = protectedBlock(block) || protectedNeighbour(drawing, opposite);
        if (issue) {
            return issue;
        }
        next[opposite] = ink;
    }
    const result = applyShape(drawing, next);
    return result.error || (result.item === item ? unchanged.Symmetry : result.item);
}

function protectedNeighbour({ volume, protectedBlock }: SpaceDrawing, target: number) {
    for (let face = 0; face < 6; face++) {
        const neighbour = adjacentCell(target, face);
        const issue = volume.cells[neighbour] && protectedBlock(neighbour);
        if (issue) {
            return issue;
        }
    }
    return '';
}

function computeRelief({ cells, block, outward, action }: Relief): SurfaceChange | undefined {
    const target = block + outward;
    if (cells[target]) {
        return;
    }
    let lower = 0;
    let higher = 0;
    let bridge = false;
    for (let face = 0; face < 4; face++) {
        const side = adjacentCell(block, face);
        if (!cells[side]) {
            lower++;
            continue;
        }
        higher += Number(cells[side + outward] > 0);
        // Both columns can lose an end in one pass. Keep a shared face between their cores.
        if (!cells[side - outward] || !cells[side - 2 * outward]) {
            bridge = true;
        }
    }

    const ink = cells[block];
    if (action === 'Smooth' && higher >= 3) {
        return { target, ink };
    }
    if (action === 'Sharpen') {
        const room = target >= 0 && target < AREA * MAX_DEPTH && !cells[target + outward];
        return room && lower > higher ? { target, ink } : undefined;
    }

    // Shave only the ends of thick runs. Preserve thin links and the colour seen from either side.
    if (bridge || lower < (action === 'Round' ? 1 : 2)) {
        return;
    }
    if (cells[block - outward] === ink && cells[block - 2 * outward]) {
        return { target: block, ink: 0 };
    }
}
