import { adjacentCell, type Volume } from '../extrusion.ts';
import type { BlockStroke } from './block-stroke.ts';
import { reflect } from './reflected-blocks.ts';

export interface ColumnEdit {
    readonly start: number;
    readonly outward: number;
    readonly delta: number;
    readonly ink: number;
}

export interface SurfaceColumns {
    readonly stroke: BlockStroke;
    readonly volume: Volume;
    readonly visible: Volume;
    readonly columns: ReadonlyMap<number, number>;
}

export function* columnEdits({ stroke, volume, visible, columns }: SurfaceColumns): Generator<ColumnEdit> {
    const face = stroke.hits[0].face;
    const mirrorAxis = ['Width', 'Height', 'Depth'].indexOf(stroke.mirror);
    function column(start: number, outward: number, delta: number) {
        // Hidden blocks expose neighbours but still occupy space needed for growth.
        const obstacles = delta > 0 ? volume.cells : visible.cells;
        if (!visible.cells[start] || obstacles[adjacentCell(start, outward)] || stroke.lockedLayer?.(start)) {
            return;
        }
        let cell = start;
        if ((stroke.shape === 'Smooth' || stroke.keepWall) && delta < 0) {
            // Leave support even when mirrored strokes approach from both sides.
            const sides = mirrorAxis === Math.floor(face / 2) ? 2 : 1;
            let thickness = 0;
            while (visible.cells[cell] && thickness <= -delta * sides) {
                thickness++;
                cell = adjacentCell(cell, outward ^ 1);
            }
            delta = Math.max(delta, -Math.floor((thickness - 1) / sides));
            cell = start;
        }
        for (let depth = 1; depth < -delta; depth++) {
            cell = adjacentCell(cell, outward ^ 1);
            if (!visible.cells[cell] || stroke.lockedLayer?.(cell)) {
                delta = -depth;
                break;
            }
        }
        return { start, outward, delta, ink: visible.cells[start] };
    }
    for (const [block, delta] of columns) {
        const direct = column(block, face, delta);
        if (direct) {
            yield direct;
        }
        if (stroke.mirror === 'Off') {
            continue;
        }
        const start = reflect(block, stroke.mirror, volume);
        const outward = mirrorAxis === Math.floor(face / 2) ? face ^ 1 : face;
        const reflected = column(start, outward, delta);
        if (reflected) {
            yield reflected;
        }
    }
}
