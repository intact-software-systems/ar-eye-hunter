import {
    AREA,
    BLOCK_SIZE,
    blockCenter,
    GRID_SIZE,
    type Volume
} from '../drawing/extrusion.ts';

export interface OccupiedBounds {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly width: number;
    readonly height: number;
    readonly depth: number;
    readonly children: readonly OccupiedBounds[];
}

interface CollisionGrid {
    readonly volume: Volume;
    readonly unit: number;
    readonly horizontalUnit: number;
}

interface Region {
    start: number;
    columns: number;
    rows: number;
    layers: number;
}

// Partition once per play object. Empty regions disappear and fully occupied
// regions stay a single box, irrespective of their colours or materials.
export function occupiedBounds(volume: Volume, scale = 1, halfTurn = false): OccupiedBounds {
    const region = {
        start: volume.minX + volume.minRow * GRID_SIZE + volume.minZ * AREA,
        columns: volume.maxX - volume.minX + 1,
        rows: volume.maxRow - volume.minRow + 1,
        layers: volume.maxZ - volume.minZ + 1
    };
    const unit = BLOCK_SIZE * scale;
    return partition({ volume, unit, horizontalUnit: halfTurn ? -unit : unit }, region, volume.count);
}

function countBlocks(volume: Volume, { start, columns, rows, layers }: Region) {
    let count = 0;
    for (let z = 0; z < layers; z++) {
        for (let row = 0; row < rows; row++) {
            const offset = start + z * AREA + row * GRID_SIZE;
            for (let x = 0; x < columns; x++) {
                if (volume.cells[offset + x]) {
                    count++;
                }
            }
        }
    }
    return count;
}

function partition(grid: CollisionGrid, region: Region, count: number): OccupiedBounds {
    const { volume, unit } = grid;
    const { start, columns, rows, layers } = region;
    const children: OccupiedBounds[] = [];
    if (count < columns * rows * layers) {
        const longest = Math.max(columns, rows, layers);
        const axis = longest === columns ? 'columns' : longest === rows ? 'rows' : 'layers';
        const stride = axis === 'columns' ? 1 : axis === 'rows' ? GRID_SIZE : AREA;
        const half = Math.floor(longest / 2);
        const first = { ...region, [axis]: half };
        const second = { ...region, start: start + half * stride, [axis]: longest - half };
        const left = countBlocks(volume, first);
        if (!left || left === count) {
            return partition(grid, left ? first : second, count);
        }
        children.push(partition(grid, first, left), partition(grid, second, count - left));
    }
    const [x, y, z] = blockCenter(volume, start);
    return {
        x: (x + (columns - 1) / 2) * grid.horizontalUnit,
        y: (y - (rows - 1) / 2) * unit,
        z: (z + (layers - 1) / 2) * grid.horizontalUnit,
        width: columns * unit,
        height: rows * unit,
        depth: layers * unit,
        children
    };
}
