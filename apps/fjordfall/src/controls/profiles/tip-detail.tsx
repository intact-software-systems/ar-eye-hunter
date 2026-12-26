import { useLayoutEffect, useRef } from 'react';

import {
    AREA,
    computeVolume,
    GRID_SIZE,
    type Sketch
} from '../../drawing/extrusion.ts';
import type { Patch } from './use-patch.ts';

export function TipDetail({ base, patch }: { readonly base: Sketch; readonly patch: Patch; }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useLayoutEffect(() => {
        const pen = ref.current?.getContext('2d');
        if (!pen) {
            return;
        }
        const tip = patch.hit.block % AREA;
        const left = tip % GRID_SIZE + patch.sideways - 8;
        const top = Math.floor(tip / GRID_SIZE) - patch.amount - 4;
        const { cells } = computeVolume(base);
        pen.fillStyle = '#112238';
        pen.fillRect(0, 0, 170, 90);
        for (let y = 0; y < 9; y++) {
            for (let x = 0; x < 17; x++) {
                if (x + left < 0 || x + left >= GRID_SIZE || y + top < 0 || y + top >= GRID_SIZE) {
                    continue;
                }
                let block = (y + top) * GRID_SIZE + x + left + (base.depth - 1) * AREA;
                while (block >= 0 && !cells[block]) {
                    block -= AREA;
                }
                if (block >= 0) {
                    pen.fillStyle = base.palette[cells[block] - 1].colour;
                    pen.fillRect(x * 10, y * 10, 10, 10);
                }
            }
        }
        pen.strokeStyle = 'white';
        pen.lineWidth = 3;
        pen.strokeRect(79, 39, 12, 12);
    }, [base, patch]);
    return <canvas ref={ref} role="img" aria-label="Tip detail" width={170} height={90} />;
}
