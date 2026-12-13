import type { ObjectPart } from '../parts/part-selection.ts';
import type { FacePoint } from '../parts/selection-mask.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { adjacentCell, AREA, computeVolume, GRID_SIZE, MAX_DEPTH, type Sketch, type Volume } from './extrusion.ts';
import { computeStroke } from './stroke.ts';

export const shapes = ['Brush', 'Line', 'Rectangle', 'Fill', 'Push', 'Pull'] as const;
export const mirrorAxes = ['Off', 'Width', 'Height', 'Depth'] as const;
export interface Brush {
    readonly shape: typeof shapes[number];
    readonly size: number;
    readonly mirror: typeof mirrorAxes[number];
}
export interface BlockStroke extends Brush {
    readonly ink: number;
    readonly tool: 'Add' | 'Remove' | 'Paint';
    readonly hits: readonly FacePoint[];
}

function surface({ block, face }: FacePoint, cells: Uint8Array) {
    const column = block % GRID_SIZE;
    const row = Math.floor(block % AREA / GRID_SIZE);
    const layer = Math.floor(block / AREA);
    function project(index: number) {
        if (face < 2) {
            return Math.floor(index / GRID_SIZE);
        }
        if (face < 4) {
            return index % GRID_SIZE + Math.floor(index / AREA) * GRID_SIZE;
        }
        return index % AREA;
    }
    function unproject(point: number) {
        if (face < 2) {
            return point * GRID_SIZE + column;
        }
        if (face < 4) {
            return point % GRID_SIZE + row * GRID_SIZE + Math.floor(point / GRID_SIZE) * AREA;
        }
        return point + layer * AREA;
    }
    const grid = Array.from({ length: AREA }, (_, i) => {
        const index = unproject(i);
        return cells[index] && !cells[adjacentCell(index, face)] ? cells[index] : 0;
    });
    return { project, unproject, grid };
}

function targets(stroke: BlockStroke, volume: Volume) {
    const { hits, shape, size } = stroke;
    const first = hits[0];
    const { project, unproject, grid } = surface(first, volume.cells);
    const points = hits.filter((hit) => hit.face === first.face && unproject(project(hit.block)) === hit.block).map(
        (hit) => project(hit.block)
    );
    const flood = shape === 'Fill' || shape === 'Pull' || shape === 'Push';
    if (flood) {
        const ink = grid[points[0]];
        const connected = grid.map((value) => Number(shape === 'Fill' ? value === ink : !!value));
        const mask = computeStroke(connected, { tool: 'Fill', points: [points[0]], ink: 2 });
        return mask.flatMap((value, index) => value === 2 ? [unproject(index)] : []);
    }
    const mask = computeStroke(Array(AREA).fill(0), { tool: shape === 'Brush' ? 'Pencil' : shape, points, ink: 1 });
    const result = new Set<number>();
    const r = Math.floor(size / 2);
    for (let i = 0; i < AREA; i++) {
        if (!mask[i]) {
            continue;
        }
        for (let x = -r; x <= r; x++) {
            if (i % GRID_SIZE + x < 0 || i % GRID_SIZE + x >= GRID_SIZE) {
                continue;
            }
            for (let y = -r; y <= r; y++) {
                const point = i + x + y * GRID_SIZE;
                if (grid[point]) {
                    result.add(unproject(point));
                }
            }
        }
    }
    return result;
}
function reflect(index: number, mirror: Brush['mirror'], volume: Volume) {
    const stride = mirror === 'Width' ? 1 : mirror === 'Height' ? GRID_SIZE : AREA;
    const axis = mirror === 'Width'
        ? volume.minX + volume.maxX
        : mirror === 'Height'
        ? volume.minRow + volume.maxRow
        : volume.minZ + volume.maxZ;
    const value = Math.floor(index / stride) % GRID_SIZE;
    const opposite = axis - value;
    return opposite < 0 || opposite >= GRID_SIZE ? -1 : index + (opposite - value) * stride;
}

export function remapPull(item: WorldObject, sketch: Sketch, face: number): WorldObject {
    const shift = face === 4 || sketch.depth - item.sketch.depth === 2 ? AREA : 0;
    const { parts, camera } = item;
    return {
        ...item,
        sketch,
        ...(camera ? { camera: { ...camera, block: camera.block + shift } } : {}),
        ...(parts
            ? {
                parts: parts.map((part) => ({
                    ...part,
                    pivot: part.pivot + shift,
                    blocks: part.blocks.map((i) => i + shift)
                }))
            }
            : {})
    };
}

function extendLayers(sketch: Sketch, stroke: BlockStroke, volume: Volume): Sketch | string {
    const face = stroke.hits[0].face;
    const both = stroke.mirror === 'Depth';
    const depth = sketch.depth + (both ? 2 : 1);
    if (depth > MAX_DEPTH || volume.hidden) {
        return 'No room to pull this face. Check the depth and hidden edits.';
    }
    const shift = face === 4 || both ? AREA : 0;
    const overrides: Record<number, number> = {};
    for (const [index, value] of Object.entries(sketch.overrides)) {
        overrides[Number(index) + shift] = value;
    }
    const ends = both ? [0, depth - 1] : [face === 4 ? 0 : depth - 1];
    for (const layer of ends) {
        sketch.grid.forEach((ink, i) => {
            if (ink) {
                overrides[layer * AREA + i] = 0;
            }
        });
        for (const index of targets(stroke, volume)) {
            const column = index % AREA;
            const ink = volume.cells[index];
            overrides[layer * AREA + column] = ink;
            if (stroke.mirror === 'Width' || stroke.mirror === 'Height') {
                const other = reflect(column, stroke.mirror, volume);
                overrides[layer * AREA + other] = ink;
            }
        }
    }
    return { ...sketch, depth, overrides };
}

function visibleSurface(volume: Volume, parts: readonly Pick<ObjectPart, 'hidden' | 'blocks'>[]) {
    const hidden = parts.filter((part) => part.hidden);
    if (!hidden.length) {
        return volume;
    }
    const cells = volume.cells.slice();
    for (const part of hidden) {
        for (const block of part.blocks) {
            cells[block] = 0;
        }
    }
    return { ...volume, cells };
}

export function sculptStroke(
    sketch: Sketch,
    stroke: BlockStroke,
    parts: readonly Pick<ObjectPart, 'hidden' | 'blocks'>[] = []
): Sketch | string {
    const first = stroke.hits[0];
    if (!first) {
        return sketch;
    }
    const volume = computeVolume(sketch);
    const { cells } = volume;
    const visible = visibleSurface(volume, parts);
    const outside = adjacentCell(first.block, first.face);
    if (!visible.cells[first.block] || visible.cells[outside]) {
        return sketch;
    }
    const overrides = { ...sketch.overrides };
    const { shape, tool, mirror } = stroke;
    if (shape === 'Pull' && first.face >= 4 && (outside < 0 || outside >= cells.length)) {
        return extendLayers(sketch, stroke, visible);
    }
    const adding = shape === 'Pull' || (tool === 'Add' && shape !== 'Push');
    const removing = shape === 'Push' || (tool === 'Remove' && shape !== 'Pull');
    let changed = false;
    for (const index of targets(stroke, visible)) {
        const destination = adding ? adjacentCell(index, first.face) : index;
        if (destination < 0 || destination >= cells.length) {
            return 'Outside the grid. Increase depth or choose another face.';
        }
        const destinations = mirror === 'Off' ? [destination] : [destination, reflect(destination, mirror, volume)];
        for (const cell of destinations) {
            if (cell < 0 || cell >= cells.length) {
                return 'The mirrored edit falls outside the grid.';
            }
            const value = removing ? 0 : shape === 'Pull' ? cells[index] : stroke.ink;
            if (cells[cell] === value || (adding ? cells[cell] !== 0 : cells[cell] === 0)) {
                continue;
            }
            overrides[cell] = value;
            changed = true;
        }
    }
    if (!changed) {
        return sketch;
    }
    const next = { ...sketch, overrides };
    if (!computeVolume(next).count) {
        return 'Keep at least one block.';
    }
    return next;
}
