import type { BlockGrid } from './projection/block-projections.ts';

export function outlineBlocks(
    pen: CanvasRenderingContext2D,
    view: BlockGrid,
    { step, colour = '#91b9cf', width = 1.25 }: { step: number; colour?: string; width?: number; }
) {
    pen.strokeStyle = colour;
    pen.lineWidth = width;
    pen.beginPath();
    view.blocks.forEach((block, i) => {
        if (block < 0) {
            return;
        }
        const col = i % view.width, row = Math.floor(i / view.width);
        const x = col * step, y = row * step;
        if (!col || view.blocks[i - 1] < 0) {
            pen.moveTo(x, y);
            pen.lineTo(x, y + step);
        }
        if (col === view.width - 1 || view.blocks[i + 1] < 0) {
            pen.moveTo(x + step, y);
            pen.lineTo(x + step, y + step);
        }
        if (!row || view.blocks[i - view.width] < 0) {
            pen.moveTo(x, y);
            pen.lineTo(x + step, y);
        }
        if (row === view.height - 1 || view.blocks[i + view.width] < 0) {
            pen.moveTo(x, y + step);
            pen.lineTo(x + step, y + step);
        }
    });
    pen.stroke();
}
