import {
    finishes,
    palette,
    type SurfaceFinish
} from './palette.ts';
export const GRID_SIZE = 64;
export const AREA = GRID_SIZE ** 2;
export const MAX_DEPTH = 16;
export const DEFAULT_DEPTH = 6;
export const BLOCK_SIZE = 0.1;
export interface Sketch {
    readonly grid: readonly number[];
    readonly palette: readonly { readonly colour: string; readonly material: typeof finishes[number]; }[];
    readonly faceFinishes?: Readonly<Record<number, SurfaceFinish>>;
    readonly faceInks?: Readonly<Record<number, number>>;
    readonly overrides: Readonly<Record<number, number>>;
    readonly depth: number;
}
interface VolumeCells {
    readonly faceInks?: Sketch['faceInks'];
    readonly cells: Uint8Array;
    readonly hidden: number;
}

export interface Volume extends VolumeCells {
    readonly count: number;
    readonly minX: number;
    readonly maxX: number;
    readonly minRow: number;
    readonly maxRow: number;
    readonly minZ: number;
    readonly maxZ: number;
}
export function createSketch(): Sketch {
    return { grid: Array(AREA).fill(0), depth: DEFAULT_DEPTH, palette, overrides: {} };
}
function computeSketchCells(sketch: Sketch): VolumeCells {
    const cells = new Uint8Array(AREA * sketch.depth);
    for (let z = 0; z < sketch.depth; z++) {
        cells.set(sketch.grid, z * AREA);
    }
    let hidden = 0;
    for (const key of Object.keys(sketch.overrides)) {
        const offset = Number(key);
        if (offset >= cells.length) {
            hidden++;
        }
        else {
            cells[offset] = sketch.overrides[offset];
        }
    }
    return { cells, hidden, faceInks: sketch.faceInks };
}

export function computeVolume(source: Sketch | VolumeCells): Volume {
    const { cells, hidden, faceInks } = 'grid' in source ? computeSketchCells(source) : source;
    let minX = GRID_SIZE, minRow = GRID_SIZE, minZ = MAX_DEPTH, maxX = -1, maxRow = -1, maxZ = -1, count = 0;
    for (let i = 0; i < cells.length; i++) {
        if (!cells[i]) {
            continue;
        }
        count++;
        const x = i % GRID_SIZE, row = Math.floor(i % AREA / GRID_SIZE), z = Math.floor(i / AREA);
        minX = Math.min(x, minX);
        minRow = Math.min(row, minRow);
        minZ = Math.min(z, minZ);
        maxX = Math.max(x, maxX);
        maxRow = Math.max(row, maxRow);
        maxZ = Math.max(z, maxZ);
    }
    return {
        ...(faceInks ? { faceInks } : {}),
        cells,
        count,
        hidden,
        minX,
        maxX,
        minRow,
        maxRow,
        minZ,
        maxZ
    };
}

interface BlockDimensions {
    readonly width: number;
    readonly height: number;
    readonly depth: number;
}
export function computeSize(volume: Volume, scale = 1): BlockDimensions {
    const unit = BLOCK_SIZE * scale;
    return {
        width: (volume.maxX - volume.minX + 1) * unit,
        height: (volume.maxRow - volume.minRow + 1) * unit,
        depth: (volume.maxZ - volume.minZ + 1) * unit
    };
}
// Local block coordinates in grid units, anchored at the bottom centre.
export function blockCenter(volume: Volume, i: number) {
    return [
        i % GRID_SIZE - (volume.minX + volume.maxX) / 2,
        volume.maxRow - Math.floor(i % AREA / GRID_SIZE) + 0.5,
        Math.floor(i / AREA) - (volume.minZ + volume.maxZ) / 2
    ];
}
export function resolveFaceInk(volume: Volume, block: number, face: number) {
    return volume.faceInks?.[block * 6 + face] ?? volume.cells[block];
}

export function* exposedFaces(cells: Uint8Array) {
    for (let i = 0; i < cells.length; i++) {
        if (!cells[i]) {
            continue;
        }
        if (i % GRID_SIZE === 0 || !cells[i - 1]) {
            yield { i, face: 0 };
        }
        if (i % GRID_SIZE === GRID_SIZE - 1 || !cells[i + 1]) {
            yield { i, face: 1 };
        }
        if (i % AREA < GRID_SIZE || !cells[i - GRID_SIZE]) {
            yield { i, face: 2 };
        }
        if (i % AREA >= AREA - GRID_SIZE || !cells[i + GRID_SIZE]) {
            yield { i, face: 3 };
        }
        if (!cells[i - AREA]) {
            yield { i, face: 4 };
        }
        if (!cells[i + AREA]) {
            yield { i, face: 5 };
        }
    }
}
export function adjacentCell(i: number, face: number) {
    const x = i % GRID_SIZE, row = Math.floor(i % AREA / GRID_SIZE);
    if (
        (face === 0 && x === 0) || (face === 1 && x === GRID_SIZE - 1) || (face === 2 && row === 0) ||
        (face === 3 && row === GRID_SIZE - 1)
    ) {
        return -1;
    }
    return i + [-1, 1, -GRID_SIZE, GRID_SIZE, -AREA, AREA][face];
}

export interface SceneHit {
    readonly id: string;
    readonly block: number;
    readonly face: number;
}
