import { adjacentCell, AREA, GRID_SIZE, type Sketch, type Volume } from '../extrusion.ts';
import { applySculpt } from './apply-sculpt.ts';
import type { BlockStroke } from './block-stroke.ts';

interface ColumnEdit {
    readonly start: number;
    readonly outward: number;
    readonly delta: number;
    readonly ink: number;
}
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
    function extend({ start, outward, delta, ink }: ColumnEdit) {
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
    function sculptColumnAt(block: number, delta: number) {
        const starts = mirrorAxis === -1
            ? [block]
            : [block, block + (centre - 2 * (Math.floor(block / stride) % GRID_SIZE)) * stride];
        for (const [side, start] of starts.entries()) {
            const outward = side === 1 && mirrorAxis === axis ? face ^ 1 : face;
            if (volume.cells[start] && !visible.cells[start]) {
                continue;
            }
            const ink = visible.cells[start] || visible.cells[block];
            const error = extend({ start, outward, delta, ink });
            if (error) {
                return error;
            }
        }
    }
    for (const [block, delta] of columns) {
        const error = sculptColumnAt(block, delta);
        if (error) {
            return error;
        }
    }
    return applySculpt({ sketch, volume, edits, symmetric: mirrorAxis === 2 && axis === 2, before, after });
}
