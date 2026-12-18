import { colours } from '../../drawing/palette.ts';
import type { Wearable } from '../explorer/wearable.ts';

export function drawBadge(context: CanvasRenderingContext2D, badge: Wearable) {
    const { width, height } = context.canvas;
    const shorter = Math.min(width, height);
    const size = Math.round(shorter * .14);
    if (size < 5) {
        return;
    }
    const inset = Math.round(shorter * .025);
    const left = width - inset - size;
    const top = height - inset - size;
    const border = Math.max(1, Math.round(size * .04));
    const original = context.fillStyle;

    function panel(margin: number, colour: string) {
        const side = size - 2 * margin;
        const corner = Math.min(border * 2 - margin, Math.floor(side / 4));
        context.fillStyle = colour;
        context.fillRect(left + margin + corner, top + margin, side - 2 * corner, side);
        context.fillRect(left + margin, top + margin + corner, side, side - 2 * corner);
    }
    panel(0, colours[0]);
    // A mid-tone outside the paint palette keeps holes distinct even on navy-and-cream artwork.
    const navy = 14;
    panel(border, badge.inks.includes(navy) ? '#607d91' : colours[navy - 1]);

    // Snap shared edges to whole pixels, preserving lone marks even on a tiny crop.
    const step = (size - 4 * border) / Math.max(badge.width, badge.height);
    const x = cellEdges(badge.width, step, size);
    const y = cellEdges(badge.height, step, size);
    for (const [i, ink] of badge.inks.entries()) {
        if (!ink) {
            continue;
        }
        const col = i % badge.width;
        const row = Math.floor(i / badge.width);
        context.fillStyle = colours[ink - 1];
        context.fillRect(
            left + x[col],
            top + y[row],
            Math.max(1, x[col + 1] - x[col]),
            Math.max(1, y[row + 1] - y[row])
        );
    }
    context.fillStyle = original;
}

function cellEdges(count: number, step: number, size: number) {
    return Array.from({ length: count + 1 }, (_, i) => Math.round(size / 2 + (i - count / 2) * step));
}
