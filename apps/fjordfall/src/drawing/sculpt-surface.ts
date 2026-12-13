import { moveFacePaint } from '../materials/face-paint.ts';
import type { BlockStroke } from './block-stroke.ts';
import { adjacentCell, AREA, computeVolume, GRID_SIZE, MAX_DEPTH, type Sketch, type Volume } from './extrusion.ts';

interface SculptSurfaceInput {
    readonly sketch: Sketch;
    readonly stroke: BlockStroke;
    readonly volume: Volume;
    readonly visible: Volume;
    readonly columns: ReadonlyMap<number, number>;
}
export function sculptSurface({ sketch, stroke, volume, visible, columns }: SculptSurfaceInput): Sketch | string {
    const { mirror } = stroke;
    const face = stroke.hits[0].face;
    const axis = Math.floor(face / 2);
    const edits = new Map<number, number>();
    const mirrorAxis = ['Width', 'Height', 'Depth'].indexOf(mirror);
    const stride = [1, GRID_SIZE, AREA][mirrorAxis];
    const centre = [volume.minX + volume.maxX, volume.minRow + volume.maxRow, volume.minZ + volume.maxZ][mirrorAxis];
    let before = 0, after = 0;
    for (const [block, delta] of columns) {
        const offset = mirrorAxis === -1 ? 0 : (centre - 2 * (Math.floor(block / stride) % GRID_SIZE)) * stride;
        const starts = mirrorAxis === -1 ? [block] : [block, block + offset];
        for (const [side, start] of starts.entries()) {
            const outward = side === 1 && mirrorAxis === axis ? face ^ 1 : face;
            if (volume.cells[start] && !visible.cells[start]) {
                continue;
            }
            const ink = visible.cells[start] || visible.cells[block];
            let cell = start;
            for (let step = 0; step < Math.abs(delta); step++) {
                if (delta > 0) {
                    cell = axis === 2 ? cell + (outward === 4 ? -AREA : AREA) : adjacentCell(cell, outward);
                    if (axis !== 2 && cell < 0) {
                        return 'Outside the grid. Choose a smaller strength.';
                    }
                    if (volume.cells[cell]) {
                        break;
                    }
                    const layer = Math.floor(cell / AREA);
                    before = Math.max(before, -layer);
                    after = Math.max(after, layer + 1 - sketch.depth);
                    edits.set(cell, ink);
                }
                else {
                    if (!visible.cells[cell]) {
                        break;
                    }
                    edits.set(cell, 0);
                    cell = adjacentCell(cell, outward ^ 1);
                }
            }
        }
    }
    if (!edits.size) {
        return sketch;
    }
    if (mirrorAxis === 2 && axis === 2) {
        before = after = Math.max(before, after);
    }
    const depth = sketch.depth + before + after;
    if (depth > MAX_DEPTH || (depth > sketch.depth && volume.hidden)) {
        return 'No room to grow. Check the depth and hidden edits.';
    }
    const overrides: Record<number, number> = {};
    for (const [key, ink] of Object.entries(sketch.overrides)) {
        overrides[Number(key) + before * AREA] = ink;
    }
    for (let z = 0; z < depth; z++) {
        if (z >= before && z < before + sketch.depth) {
            continue;
        }
        sketch.grid.forEach((ink, i) => {
            if (ink) {
                overrides[z * AREA + i] = 0;
            }
        });
    }
    for (const [cell, value] of edits) {
        overrides[cell + before * AREA] = value;
    }
    const next = { ...sketch, depth, overrides };
    const result = computeVolume(next);
    return result.count
        ? moveFacePaint(next, result.cells, (block) => block + before * AREA)
        : 'Keep at least one block.';
}
