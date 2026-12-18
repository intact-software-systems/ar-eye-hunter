import { computeStroke } from '../board/stroke.ts';
import { adjacentCell, AREA, GRID_SIZE, type Volume } from '../extrusion.ts';
import type { BlockStroke, Brush } from './block-stroke.ts';

interface BrushProjection {
    readonly stroke: BlockStroke;
    readonly volume: Volume;
    readonly project: (block: number) => number;
    readonly top: Map<number, number>;
}

export function brushFootprint({ stroke, volume, project, top }: BrushProjection) {
    const { hits } = stroke;
    const face = hits[0].face;
    const points: number[] = [];
    for (const hit of hits) {
        if (hit.face !== face || !volume.cells[hit.block] || volume.cells[adjacentCell(hit.block, face)]) {
            continue;
        }
        const point = project(hit.block);
        top.set(point, hit.block);
        points.push(point);
    }
    const path = computeStroke(Array(AREA).fill(0), { points, tool: 'Pencil', ink: 1 });
    return computeBrushAmounts(stroke, path.flatMap((mark, point) => mark ? [point] : []), top);
}

export function computeBrushAmounts(
    { size, strength, shape }: Brush,
    points: readonly number[],
    top: ReadonlyMap<number, number>
) {
    const radius = Math.floor(size / 2);
    const columns = new Map<number, number>();
    for (const point of points) {
        for (let y = -radius; y <= radius; y++) {
            for (let x = -radius; x <= radius; x++) {
                const column = point % GRID_SIZE + x;
                if (column < 0 || column >= GRID_SIZE) {
                    continue;
                }
                const block = top.get(point + x + y * GRID_SIZE);
                if (block === undefined) {
                    continue;
                }
                const distance = Math.hypot(x, y);
                if ((shape === 'Pinch' || shape === 'Carve' || shape === 'Puff') && distance > radius) {
                    continue;
                }
                let amount = strength;
                if (shape === 'Carve' || shape === 'Pinch') {
                    amount = Math.ceil(strength * (1 - distance / (radius + 1)));
                }
                if (shape === 'Puff') {
                    // Sample the upper half of an ellipsoid at each column centre.
                    const height = Math.sqrt(1 - (distance / (size / 2)) ** 2);
                    amount = Math.max(1, Math.round(strength * height));
                }
                columns.set(block, Math.max(columns.get(block) ?? 0, amount));
            }
        }
    }
    return columns;
}
