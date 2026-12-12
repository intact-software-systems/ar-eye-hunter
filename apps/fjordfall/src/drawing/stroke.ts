import { GRID_SIZE } from './extrusion.ts';

export const tools = ['Pencil', 'Brush', 'Line', 'Rectangle', 'Ellipse', 'Fill', 'Eraser'] as const;
export interface Stroke {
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
        flood(grid, first, ink);
    }
    else if (tool === 'Ellipse' || tool === 'Rectangle') {
        outline(grid, stroke);
    }
    else {
        const path = tool === 'Line' ? [first, last] : points;
        for (let index = 0; index < path.length; index++) {
            segment(grid, [path[Math.max(0, index - 1)], path[index]], stroke);
        }
    }
    return grid;
}

function paint(grid: number[], point: readonly number[], ink: number) {
    const [x, y] = point;
    if (x >= 0 && x < GRID_SIZE && y >= 0 && y < GRID_SIZE) {
        grid[y * GRID_SIZE + x] = ink;
    }
}
function segment(grid: number[], ends: number[], stroke: Stroke) {
    const [a, b] = ends;
    const x = a % GRID_SIZE, y = Math.floor(a / GRID_SIZE);
    const dx = b % GRID_SIZE - x, dy = Math.floor(b / GRID_SIZE) - y;
    const length = Math.max(1, Math.abs(dx), Math.abs(dy));
    const radius = stroke.tool === 'Brush' ? 1 : 0;
    for (let i = 0; i <= length; i++) {
        for (let u = -radius; u <= radius; u++) {
            for (let v = -radius; v <= radius; v++) {
                paint(
                    grid,
                    [Math.round(x + i * dx / length) + u, Math.round(y + i * dy / length) + v],
                    stroke.tool === 'Eraser' ? 0 : stroke.ink
                );
            }
        }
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
            paint(grid, [
                Math.round(x + dx * (1 + Math.cos(angle)) / 2),
                Math.round(y + dy * (1 + Math.sin(angle)) / 2)
            ], stroke.ink);
        }
    }
    else {
        const corners = [a, a + dx, b, b - dx, a];
        for (let i = 1; i < corners.length; i++) {
            segment(grid, [corners[i - 1], corners[i]], stroke);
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
