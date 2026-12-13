import type { BlockStroke } from './block-stroke.ts';
import { adjacentCell, AREA, GRID_SIZE, type Volume } from './extrusion.ts';
import { computeStroke } from './stroke.ts';

export function brushColumns(stroke: BlockStroke, volume: Volume, project: (block: number) => number) {
    const { shape, hits, size, strength } = stroke;
    const face = hits[0].face;
    const axis = Math.floor(face / 2);
    const stride = [1, GRID_SIZE, AREA][axis];
    const direction = face % 2 ? 1 : -1;
    const height = (i: number) => direction * (Math.floor(i / stride) % GRID_SIZE);
    const distanceFromStart = (i: number) => Math.abs(height(i) - height(hits[0].block));
    const top = new Map<number, number>();
    volume.cells.forEach((ink, i) => {
        if (!ink || volume.cells[adjacentCell(i, face)]) {
            return;
        }
        const point = project(i);
        const previous = top.get(point);
        if (previous === undefined || distanceFromStart(i) < distanceFromStart(previous)) {
            top.set(point, i);
        }
    });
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
    const radius = Math.floor(size / 2);
    const columns = new Map<number, number>();
    path.forEach((mark, point) => {
        if (!mark) {
            return;
        }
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
                if (shape === 'Carve' && distance > radius) {
                    continue;
                }
                const amount = shape === 'Carve' ? Math.ceil(strength * (1 - distance / (radius + 1))) : strength;
                columns.set(block, Math.max(columns.get(block) ?? 0, amount));
            }
        }
    });
    const changes = new Map<number, number>();
    for (const [block, amount] of columns) {
        let delta = shape === 'Raise' ? amount : -amount;
        if (shape === 'Flatten') {
            delta = height(hits[0].block) - height(block);
        }
        if (shape === 'Smooth') {
            let sum = 0, count = 0;
            for (let side = 0; side < 6; side++) {
                if (Math.floor(side / 2) === axis) {
                    continue;
                }
                const neighbour = adjacentCell(block, side);
                if (neighbour < 0 || neighbour >= volume.cells.length) {
                    continue;
                }
                const other = top.get(project(neighbour));
                if (other === undefined) {
                    continue;
                }
                sum += height(other) - height(block);
                count++;
            }
            delta = count ? Math.round(sum / count) : 0;
        }
        changes.set(block, Math.max(-strength, Math.min(strength, delta)));
    }
    return changes;
}
