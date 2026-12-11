import {
    BOARD_SIZE,
    BRUSHES
} from '../drawing/ink.ts';
import type { BoardStroke } from '../drawing/ink.ts';

/** Paints one brush stroke in board units; the context's transform maps the board onto its canvas. */
export function paintStroke(context: CanvasRenderingContext2D, stroke: BoardStroke): void {
    const { points, style } = stroke;
    const brush = BRUSHES[style];
    const radius = BOARD_SIZE.strokeRadius;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) {
        context.lineTo(point.x, point.y);
    }
    if (points.length === 1) {
        context.lineTo(points[0].x + 0.001, points[0].y);
    }
    context.lineWidth = radius * 2;
    context.strokeStyle = brush.edge;
    context.stroke();
    context.lineWidth = radius * 1.62;
    context.strokeStyle = brush.color;
    context.stroke();
    context.save();
    context.translate(0, radius * 0.28);
    context.lineWidth = radius * (style === 'pencil' ? 0.32 : 0.22);
    context.strokeStyle = brush.shine;
    if (style === 'chalk') {
        context.setLineDash([radius * 0.25, radius * 1.15]);
    }
    else if (style === 'pencil') {
        context.setLineDash([radius * 3.2, radius * 0.65]);
    }
    context.stroke();
    context.restore();
}
