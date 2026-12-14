import { GRID_SIZE } from './extrusion.ts';

export const tools = ['Pencil', 'Brush', 'Line', 'Rectangle', 'Ellipse', 'Fill', 'Eraser'] as const;
export class StrokePath {
    readonly points: number[];
    readonly pressures?: number[];

    constructor(cell: number, pressure?: number) {
        this.points = [cell];
        if (pressure !== undefined) {
            this.pressures = [pressure];
        }
    }

    append(cell: number, pressure: number) {
        const { points, pressures } = this;
        const last = points.length - 1;
        if (points[last] === cell) {
            if (!pressures || pressures[last] === pressure) {
                return false;
            }
            // A stationary pen only needs arrival, peak and departure samples.
            if (points[last - 1] === cell && points[last - 2] === cell) {
                pressures[last - 1] = Math.max(pressures[last - 1], pressures[last]);
                pressures[last] = pressure;
                return true;
            }
        }
        points.push(cell);
        pressures?.push(pressure);
        return true;
    }
}
export const symmetries = ['Off', 'Left and right', 'Top and bottom', 'Both'] as const;
export interface Stroke {
    readonly pressures?: readonly number[];
    readonly symmetry?: typeof symmetries[number];
    readonly round?: boolean;
    readonly size?: number;
    readonly tool: typeof tools[number];
    readonly ink: number;
    readonly points: readonly number[];
}
export function computeStroke(original: readonly number[], stroke: Stroke): number[] {
    const grid = original.slice();
    const { tool, points, ink } = stroke;
    if (!points.length) {
        return grid;
    }
    const first = points[0];
    const last = points[points.length - 1];
    if (tool === 'Fill') {
        for (const seed of reflections(first, stroke.symmetry)) {
            flood(grid, seed, ink);
        }
    }
    else if (tool === 'Ellipse' || tool === 'Rectangle') {
        outline(grid, stroke);
    }
    else {
        const path = tool === 'Line' ? [first, last] : points;
        const pressure = tool === 'Brush' || tool === 'Eraser' ? stroke.pressures : undefined;
        for (let index = 0; index < path.length; index++) {
            const previous = Math.max(0, index - 1);
            segment(grid, {
                from: path[previous],
                to: path[index],
                start: pressure?.[previous],
                end: pressure?.[index]
            }, stroke);
        }
    }
    return grid;
}

function reflections(point: number, symmetry: Stroke['symmetry']) {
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
function stamp(grid: number[], point: { x: number; y: number; pressure?: number; }, stroke: Stroke) {
    const { x, y, pressure } = point;
    const size = stroke.size ?? (pressure !== undefined ? 9 : stroke.tool === 'Brush' ? 3 : 1);
    const radius = stroke.tool === 'Pencil' ? 0 : Math.round(Math.floor(size / 2) * (pressure ?? 1));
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
}
function segment(grid: number[], ends: Segment, stroke: Stroke) {
    const { from: a, to: b, start, end } = ends;
    const x = a % GRID_SIZE, y = Math.floor(a / GRID_SIZE);
    const dx = b % GRID_SIZE - x, dy = Math.floor(b / GRID_SIZE) - y;
    const length = Math.max(1, Math.abs(dx), Math.abs(dy));
    for (let i = 0; i <= length; i++) {
        const pressure = start !== undefined && end !== undefined && Number.isFinite(start) && Number.isFinite(end)
            ? Math.max(0, Math.min(1, ((length - i) * start + i * end) / length))
            : undefined;
        stamp(grid, { x: Math.round(x + i * dx / length), y: Math.round(y + i * dy / length), pressure }, stroke);
    }
}
function outline(grid: number[], stroke: Stroke) {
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
function flood(grid: number[], first: number, ink: number) {
    const from = grid[first];
    if (from === ink) {
        return;
    }
    const stack = [first];
    while (stack.length) {
        const i = stack.pop()!;
        if (grid[i] !== from) {
            continue;
        }
        grid[i] = ink;
        if (i % GRID_SIZE) {
            stack.push(i - 1);
        }
        if (i % GRID_SIZE !== GRID_SIZE - 1) {
            stack.push(i + 1);
        }
        stack.push(i - GRID_SIZE, i + GRID_SIZE);
    }
}
