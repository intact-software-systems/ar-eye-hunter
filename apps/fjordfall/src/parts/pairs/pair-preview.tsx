import { useLayoutEffect, useRef } from 'react';

import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { outlineBlocks } from '../../layers/outline-blocks.ts';
import {
    projectBlocks,
    resolveDrawingSide,
    type BlockGrid
} from '../../layers/projection/block-projections.ts';
import { paintProjection } from '../../layers/projection/projection-canvas.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { PartPair } from './part-pairs.ts';

interface PairProps {
    readonly item: WorldObject;
    readonly pair: PartPair;
}

interface PairGrid extends BlockGrid {
    readonly minX: number;
    readonly minRow: number;
}

// Include the starting positions so the dashed outlines stay visible after an inward move.
function pairGrid(item: WorldObject, pair: PartPair): PairGrid {
    const view = projectBlocks(item)[resolveDrawingSide(item.forward)];
    let { minX, maxX, minRow, maxRow } = view.volume;
    for (const side of [pair.left, pair.right]) {
        if (!side.dx && !side.dy) {
            continue;
        }
        for (const block of side.blocks) {
            const x = block % GRID_SIZE, row = Math.floor(block % AREA / GRID_SIZE);
            minX = Math.min(minX, x);
            minRow = Math.min(minRow, row);
            maxX = Math.max(maxX, x);
            maxRow = Math.max(maxRow, row);
        }
    }
    const width = maxX - minX + 1, height = maxRow - minRow + 1;
    if (width === view.width && height === view.height) {
        return { ...view, minX, minRow };
    }
    const blocks = Array<number>(width * height).fill(-1);
    const inks = Array<number>(width * height).fill(0);
    view.blocks.forEach((block, i) => {
        if (block >= 0) {
            const index = (Math.floor(block % AREA / GRID_SIZE) - minRow) * width + block % GRID_SIZE - minX;
            blocks[index] = block;
            inks[index] = view.inks[i];
        }
    });
    return { width, height, minX, minRow, blocks, inks };
}

function markPart(
    { pen, step, view }: ReturnType<typeof paintProjection> & { view: PairGrid; },
    side: PartPair['left'],
    label: string
) {
    if (!side.include) {
        return;
    }
    const colour = label === 'A' ? '#65ffcb' : '#ffcd63';
    const blocks = Array<number>(view.blocks.length).fill(-1);
    let x = 0, y = 0;
    for (const block of side.blocks) {
        const col = block % GRID_SIZE + side.dx - view.minX;
        const row = Math.floor(block % AREA / GRID_SIZE) + side.dy - view.minRow;
        blocks[row * view.width + col] = block;
        x += col + .5;
        y += row + .5;
    }
    const mask = { ...view, blocks };
    pen.save();
    if (side.dx || side.dy) {
        pen.translate(-side.dx * step, -side.dy * step);
        pen.setLineDash([3, 3]);
        outlineBlocks(pen, mask, { step, colour: '#fff', width: 2 });
        pen.restore();
        pen.save();
    }
    outlineBlocks(pen, mask, { step, colour: '#102237', width: 5 });
    outlineBlocks(pen, mask, { step, colour, width: 2.5 });
    pen.font = 'bold 15px sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillStyle = colour;
    pen.lineJoin = 'round';
    pen.strokeStyle = '#102237';
    pen.lineWidth = 4;
    const left = x * step / side.blocks.length, top = y * step / side.blocks.length;
    pen.strokeText(label, left, top);
    pen.fillText(label, left, top);
    pen.restore();
}

export function PairPreview({ item, pair }: PairProps) {
    const ref = useRef<HTMLCanvasElement>(null);
    useLayoutEffect(() => {
        const canvas = ref.current!;
        const view = pairGrid(item, pair);
        function draw() {
            const frame = paintProjection(canvas, { view, palette: item.sketch.palette, cursor: -1 }, []);
            markPart({ ...frame, view }, pair.left, 'A');
            markPart({ ...frame, view }, pair.right, 'B');
        }
        const resize = new ResizeObserver(draw);
        resize.observe(canvas);
        draw();
        return () => resize.disconnect();
    }, [item, pair]);
    return <canvas aria-label="Pair preview" role="img" ref={ref} />;
}
