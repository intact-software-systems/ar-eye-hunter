import { adjacentCell, AREA, GRID_SIZE, type Volume } from '../extrusion.ts';
import type { BlockStroke } from './block-stroke.ts';
import { brushFootprint } from './brush-footprint.ts';
import { faceProjection, targets } from './stroke-targets.ts';

export function surfaceColumns(stroke: BlockStroke, visible: Volume) {
    const { shape, strength } = stroke;
    if (shape === 'Pull' || shape === 'Push') {
        const amount = shape === 'Pull' ? strength : -strength;
        return new Map(Array.from(targets(stroke, visible), (block) => [block, amount] as const));
    }
    if (shape !== 'Brush' && shape !== 'Line' && shape !== 'Rectangle' && shape !== 'Fill') {
        return brushColumns(stroke, visible);
    }
}

function brushColumns(stroke: BlockStroke, volume: Volume) {
    const { shape, hits, strength } = stroke;
    const face = hits[0].face;
    const project = faceProjection(face);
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
    const columns = brushFootprint({ stroke, volume, project, top });
    function smoothingDelta(block: number) {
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
        return count ? Math.round(sum / count) : 0;
    }
    const changes = new Map<number, number>();
    for (const [block, amount] of columns) {
        let delta = shape === 'Raise' || shape === 'Puff' || shape === 'Pinch' ? amount : -amount;
        if (shape === 'Flatten') {
            delta = height(hits[0].block) - height(block);
        }
        if (shape === 'Smooth') {
            delta = smoothingDelta(block);
        }
        changes.set(block, Math.max(-strength, Math.min(strength, delta)));
    }
    return changes;
}
