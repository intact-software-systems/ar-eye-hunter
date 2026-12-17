import type { FacePoint } from '../../parts/selection-mask.ts';
import { computeStroke } from '../board/stroke.ts';
import { adjacentCell, AREA, GRID_SIZE, type Volume } from '../extrusion.ts';
import type { BlockStroke, Brush } from './block-stroke.ts';

export function faceProjection(face: number) {
    return (index: number) => {
        if (face < 2) {
            return Math.floor(index / GRID_SIZE);
        }
        if (face < 4) {
            return index % GRID_SIZE + Math.floor(index / AREA) * GRID_SIZE;
        }
        return index % AREA;
    };
}
function surface({ block, face }: FacePoint, cells: Uint8Array) {
    const project = faceProjection(face);
    const column = block % GRID_SIZE;
    const row = Math.floor(block % AREA / GRID_SIZE);
    const layer = Math.floor(block / AREA);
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

export function targets(stroke: BlockStroke, volume: Volume) {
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
export function reflect(index: number, mirror: Brush['mirror'], volume: Volume) {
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
