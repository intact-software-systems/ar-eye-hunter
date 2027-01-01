import { GRID_SIZE } from '../extrusion.ts';
import type { Stroke } from './stroke.ts';

export function reflections(point: number, symmetry: Stroke['symmetry']) {
    const points = [point];
    if (symmetry === 'Left and right' || symmetry === 'Both') {
        points.push(point + GRID_SIZE - 1 - 2 * (point % GRID_SIZE));
    }
    if (symmetry === 'Top and bottom' || symmetry === 'Both') {
        const offset = (GRID_SIZE - 1 - 2 * Math.floor(point / GRID_SIZE)) * GRID_SIZE;
        points.push(...points.map((p) => p + offset));
    }
    return points;
}
interface StampPoint {
    readonly x: number;
    readonly y: number;
    readonly pressure?: number;
    readonly progress?: number;
}

export function resolveStrokeWidth(stroke: Stroke, pressure: number | undefined) {
    if (stroke.tool === 'Pencil') {
        return 1;
    }
    return stroke.size ?? (pressure !== undefined ? 9 : stroke.tool === 'Brush' ? 3 : 1);
}

function stamp(grid: number[], point: StampPoint, stroke: Stroke) {
    const { x, y, pressure, progress } = point;
    const size = resolveStrokeWidth(stroke, pressure);
    const taper = progress === undefined ? 1 : Math.min(1, progress * 3, (1 - progress) * 3);
    const radius = Math.round(Math.floor(size / 2) * (pressure ?? 1) * taper);
    const ink = stroke.tool === 'Eraser' ? 0 : stroke.ink;
    for (let row = Math.max(0, y - radius); row <= Math.min(GRID_SIZE - 1, y + radius); row++) {
        for (let column = Math.max(0, x - radius); column <= Math.min(GRID_SIZE - 1, x + radius); column++) {
            if (stroke.round && (row - y) ** 2 + (column - x) ** 2 > radius ** 2) {
                continue;
            }
            const i = row * GRID_SIZE + column;
            grid[i] = ink;
            if (stroke.symmetry && stroke.symmetry !== 'Off') {
                for (const reflected of reflections(i, stroke.symmetry)) {
                    grid[reflected] = ink;
                }
            }
        }
    }
}
interface Segment {
    readonly from: number;
    readonly to: number;
    readonly start?: number;
    readonly end?: number;
    readonly fromProgress?: number;
    readonly toProgress?: number;
}
export function segment(grid: number[], ends: Segment, stroke: Stroke) {
    const { from, to, start, end } = ends;
    const x = from % GRID_SIZE, y = Math.floor(from / GRID_SIZE);
    const dx = to % GRID_SIZE - x, dy = Math.floor(to / GRID_SIZE) - y;
    const length = Math.max(1, Math.abs(dx), Math.abs(dy));
    for (let i = 0; i <= length; i++) {
        const pressure = start !== undefined && end !== undefined && Number.isFinite(start) && Number.isFinite(end)
            ? Math.max(0, Math.min(1, ((length - i) * start + i * end) / length))
            : undefined;
        const progress = ends.fromProgress !== undefined && ends.toProgress !== undefined
            ? ((length - i) * ends.fromProgress + i * ends.toProgress) / length
            : undefined;
        stamp(
            grid,
            { x: Math.round(x + i * dx / length), y: Math.round(y + i * dy / length), pressure, progress },
            stroke
        );
    }
}
export function outline(grid: number[], stroke: Stroke) {
    const a = stroke.points[0], b = stroke.points[stroke.points.length - 1];
    const x = a % GRID_SIZE, y = Math.floor(a / GRID_SIZE);
    const dx = b % GRID_SIZE - x, dy = Math.floor(b / GRID_SIZE) - y;
    if (stroke.tool === 'Ellipse') {
        const steps = Math.ceil(Math.PI * Math.max(1, Math.abs(dx), Math.abs(dy)) * 2);
        for (let i = 0; i < steps; i++) {
            const angle = i * Math.PI * 2 / steps;
            stamp(grid, {
                x: Math.round(x + dx * (1 + Math.cos(angle)) / 2),
                y: Math.round(y + dy * (1 + Math.sin(angle)) / 2)
            }, stroke);
        }
    }
    else {
        const corners = [a, a + dx, b, b - dx, a];
        for (let i = 1; i < corners.length; i++) {
            segment(grid, { from: corners[i - 1], to: corners[i] }, stroke);
        }
    }
}
