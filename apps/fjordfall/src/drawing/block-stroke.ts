import { moveFacePaint } from '../materials/face-paint.ts';
import type { ObjectPart } from '../parts/part-selection.ts';
import type { FacePoint } from '../parts/selection-mask.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { brushColumns } from './brush-columns.ts';
import { adjacentCell, AREA, computeVolume, GRID_SIZE, type Sketch, type Volume } from './extrusion.ts';
import { sculptSurface } from './sculpt-surface.ts';
import { computeStroke } from './stroke.ts';

export const shapes = [
    'Brush',
    'Line',
    'Rectangle',
    'Fill',
    'Push',
    'Pull',
    'Raise',
    'Lower',
    'Carve',
    'Flatten',
    'Smooth'
] as const;
export const mirrorAxes = ['Off', 'Width', 'Height', 'Depth'] as const;
export interface Brush {
    readonly shape: typeof shapes[number];
    readonly strength: number;
    readonly size: number;
    readonly mirror: typeof mirrorAxes[number];
}
export interface BlockStroke extends Brush {
    readonly ink: number;
    readonly tool: 'Add' | 'Remove' | 'Paint';
    readonly hits: readonly FacePoint[];
}

export function allowsShape(tool: string, shape: Brush['shape']) {
    switch (shape) {
        case 'Raise':
        case 'Pull':
            return tool === 'Add';
        case 'Lower':
        case 'Carve':
        case 'Push':
            return tool === 'Remove';
        case 'Smooth':
        case 'Flatten':
            return tool === 'Add' || tool === 'Remove';
        default:
            return true;
    }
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
    const mask = computeStroke(Array(AREA).fill(0), {
        tool: shape === 'Rectangle' || shape === 'Line' ? shape : 'Pencil',
        points,
        ink: 1
    });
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

export function remapPull(item: WorldObject, sketch: Sketch, stroke: BlockStroke): WorldObject {
    const growth = sketch.depth - item.sketch.depth;
    const shift = AREA * (stroke.mirror === 'Depth' ? growth / 2 : stroke.hits[0].face === 4 ? growth : 0);
    const { parts, camera, swimDesign } = item;
    const fin = swimDesign?.fin;
    return {
        ...item,
        sketch,
        ...(fin ? { swimDesign: { ...swimDesign, fin: { ...fin, face: fin.face + shift * 6 } } } : {}),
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

export function visibleSurface(volume: Volume, parts: readonly Pick<ObjectPart, 'hidden' | 'blocks'>[]) {
    const hidden = parts.flatMap((part) => part.hidden ? part.blocks : []);
    if (!hidden.length) {
        return volume;
    }
    const cells = volume.cells.slice();
    for (const block of hidden) {
        cells[block] = 0;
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
    const { shape, mirror } = stroke;
    if (shape !== 'Brush' && shape !== 'Line' && shape !== 'Rectangle' && shape !== 'Fill') {
        const columns = shape === 'Pull' || shape === 'Push'
            ? new Map(
                Array.from(
                    targets(stroke, visible),
                    (i) => [i, shape === 'Pull' ? stroke.strength : -stroke.strength] as const
                )
            )
            : brushColumns(stroke, visible, surface(first, visible.cells).project);
        return sculptSurface({ sketch, stroke, volume, visible, columns });
    }
    const tool = stroke.tool;
    let changed = false;
    for (const index of targets(stroke, visible)) {
        const destination = tool === 'Add' ? adjacentCell(index, first.face) : index;
        if (destination < 0 || destination >= cells.length) {
            return 'Outside the grid. Increase depth or choose another face.';
        }
        const destinations = mirror === 'Off' ? [destination] : [destination, reflect(destination, mirror, volume)];
        for (const cell of destinations) {
            if (cell < 0 || cell >= cells.length) {
                return 'The mirrored edit falls outside the grid.';
            }
            const value = tool === 'Remove' ? 0 : stroke.ink;
            if (cells[cell] === value || (tool === 'Add' ? cells[cell] !== 0 : cells[cell] === 0)) {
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
    const result = computeVolume(next);
    if (!result.count) {
        return 'Keep at least one block.';
    }
    return moveFacePaint(next, result.cells, (block) => block);
}
