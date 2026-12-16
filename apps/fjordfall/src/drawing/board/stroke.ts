import { GRID_SIZE } from '../extrusion.ts';
import { outline, reflections, segment } from './stamp.ts';

export const tools = ['Pencil', 'Brush', 'Line', 'Rectangle', 'Ellipse', 'Fill', 'Eraser'] as const;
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
