import { GRID_SIZE } from '../extrusion.ts';
import { resolveStrokeWidth } from './stamp.ts';
import type { Stroke } from './stroke.ts';

interface Sample {
    readonly x: number;
    readonly y: number;
}

export function computeSnappedStroke(stroke: Stroke): Stroke {
    const { tool, points } = stroke;
    if (
        points.length < 2 || tool === 'Eraser' || tool === 'Fill' || (tool === 'Line' && stroke.curve) ||
        (tool === 'Brush' && (stroke.pressures || stroke.taper))
    ) {
        return stroke;
    }

    const start = toSample(points[0]);
    const end = toSample(points[points.length - 1]);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const span = Math.max(Math.abs(dx), Math.abs(dy));
    const freehand = tool === 'Brush' || tool === 'Pencil';
    if (freehand && !isStraight(points, start, end)) {
        return computeClosedStroke(stroke);
    }
    if (span < 5) {
        return stroke;
    }

    const tolerance = Math.max(1, span * .12);
    const line = freehand || tool === 'Line';
    let target = points[points.length - 1];
    if (line && Math.abs(dx) <= tolerance) {
        target -= dx;
    }
    else if (line && Math.abs(dy) <= tolerance) {
        target -= dy * GRID_SIZE;
    }
    else if (Math.abs(Math.abs(dx) - Math.abs(dy)) <= tolerance) {
        const side = Math.min(Math.abs(dx), Math.abs(dy));
        target = points[0] + side * (Math.sign(dx) + GRID_SIZE * Math.sign(dy));
    }
    return { ...stroke, points: [points[0], target] };
}

function toSample(point: number): Sample {
    return { x: point % GRID_SIZE, y: Math.floor(point / GRID_SIZE) };
}

function isStraight(points: readonly number[], start: Sample, end: Sample) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length < 5) {
        return false;
    }
    let furthest = 0;
    let furthestLeft = 0;
    let furthestRight = 0;
    for (const point of points) {
        const { x, y } = toSample(point);
        const along = ((x - start.x) * dx + (y - start.y) * dy) / length;
        const across = ((x - start.x) * dy - (y - start.y) * dx) / length;
        if (Math.abs(across) > Math.max(1.5, length * .06) || along < furthest - 1.5) {
            return false;
        }
        // A hook retreats on a 45° axis even when it still advances along the stroke.
        // Allow two cells of sideways jitter, independent of the sampling rate.
        const left = along + across;
        const right = along - across;
        if (left < furthestLeft - 2 || right < furthestRight - 2) {
            return false;
        }
        furthest = Math.max(furthest, along);
        furthestLeft = Math.max(furthestLeft, left);
        furthestRight = Math.max(furthestRight, right);
    }
    return true;
}

function computeClosedStroke(stroke: Stroke): Stroke {
    const samples = stroke.points.map(toSample);
    const first = samples[0];
    const last = samples[samples.length - 1];
    let left = first.x, right = first.x, top = first.y, bottom = first.y;
    for (const { x, y } of samples) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
    }
    const width = right - left;
    const height = bottom - top;
    const side = Math.min(width, height);
    if (
        side < 8 || Math.abs(width - height) > side * .15 || Math.hypot(first.x - last.x, first.y - last.y) > side * .2
    ) {
        return stroke;
    }

    const tool = resolveLoop(samples, { x: left + width / 2, y: top + height / 2 }, (width + height) / 4);
    if (!tool) {
        return stroke;
    }
    const start = top * GRID_SIZE + left;
    const size = resolveStrokeWidth(stroke, undefined);
    return { ...stroke, tool, size, points: [start, start + side * (GRID_SIZE + 1)] };
}

function resolveLoop(samples: readonly Sample[], centre: Sample, radius: number) {
    let circleError = 0;
    let squareError = 0;
    let turn = 0;
    let previous = samples[samples.length - 1];
    for (const sample of samples) {
        const x = sample.x - centre.x;
        const y = sample.y - centre.y;
        const a = previous.x - centre.x;
        const b = previous.y - centre.y;
        const angle = Math.atan2(a * y - b * x, a * x + b * y);
        turn += angle;
        // Check each chord as well as its endpoints so a diagonal cut cannot pass as a side.
        squareError = Math.max(
            squareError,
            Math.abs(Math.max(Math.abs(x), Math.abs(y)) - radius),
            Math.abs(Math.max(Math.abs(x + a), Math.abs(y + b)) / 2 - radius)
        );
        circleError = Math.max(
            circleError,
            Math.abs(Math.hypot(x, y) - radius),
            Math.abs(Math.hypot(x + a, y + b) / 2 - radius)
        );
        previous = sample;
    }
    if (
        Math.abs(Math.abs(turn) - 2 * Math.PI) > .01 ||
        Math.min(squareError, circleError) > Math.max(1.25, radius * .16)
    ) {
        return undefined;
    }
    if (squareError < circleError) {
        return 'Rectangle';
    }
    // At small radii the grid tolerance alone admits the flat sides of a diamond.
    return circleError <= radius * .25 ? 'Ellipse' : undefined;
}
