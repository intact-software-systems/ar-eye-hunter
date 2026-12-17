import {
    adjacentCell,
    AREA,
    type Sketch,
    type Volume
} from '../extrusion.ts';
import { applySculpt } from './apply-sculpt.ts';
import type { BlockStroke } from './block-stroke.ts';
import { reflect } from './stroke-targets.ts';

interface ColumnEdit {
    readonly start: number;
    readonly outward: number;
    readonly delta: number;
    readonly ink: number;
}
interface SurfaceColumns {
    readonly stroke: BlockStroke;
    readonly volume: Volume;
    readonly visible: Volume;
    readonly columns: ReadonlyMap<number, number>;
}
export function* columnEdits({ stroke, volume, visible, columns }: SurfaceColumns): Generator<ColumnEdit> {
    const face = stroke.hits[0].face;
    const mirrorAxis = ['Width', 'Height', 'Depth'].indexOf(stroke.mirror);
    for (const [block, delta] of columns) {
        // Hidden parts expose faces for editing but still occupy space needed for growth.
        const obstacles = delta > 0 ? volume.cells : visible.cells;
        if (!obstacles[adjacentCell(block, face)]) {
            yield { start: block, outward: face, delta, ink: visible.cells[block] };
        }
        if (stroke.mirror === 'Off') {
            continue;
        }
        const start = reflect(block, stroke.mirror, volume);
        const outward = mirrorAxis === Math.floor(face / 2) ? face ^ 1 : face;
        if (!visible.cells[start] || obstacles[adjacentCell(start, outward)]) {
            continue;
        }
        yield { start, outward, delta, ink: visible.cells[start] };
    }
}

interface SculptSurfaceInput extends SurfaceColumns {
    readonly sketch: Sketch;
}
export function sculptSurface(input: SculptSurfaceInput): Sketch | string {
    const { sketch, stroke, volume, visible } = input;
    const face = stroke.hits[0].face;
    const axis = Math.floor(face / 2);
    const edits = new Map<number, number>();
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
    for (const edit of columnEdits(input)) {
        const error = extend(edit);
        if (error) {
            return error;
        }
    }
    return applySculpt({ sketch, volume, edits, symmetric: stroke.mirror === 'Depth' && axis === 2, before, after });
}
