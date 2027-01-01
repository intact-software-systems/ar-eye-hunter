import { floodPixels, neighbours } from '../outline-regions.ts';
import { computeOutlineGaps } from './compute-outline-gaps.ts';
import { computeSnappedStroke } from './compute-snapped-stroke.ts';
import {
    outline,
    reflections,
    segment
} from './stamp.ts';
import {
    computeCurvePath,
    computeEndJoin,
    computeProgress,
    computeSteadyPath
} from './stroke-assists.ts';

export const tools = ['Pencil', 'Brush', 'Line', 'Rectangle', 'Ellipse', 'Fill', 'Eraser'] as const;
export const symmetries = ['Off', 'Left and right', 'Top and bottom', 'Both'] as const;
export interface Stroke {
    readonly snap?: boolean;
    readonly steady?: boolean;
    readonly taper?: boolean;
    readonly curve?: boolean;
    readonly join?: boolean;
    readonly tolerance?: 0 | 1 | 2;
    readonly pressures?: readonly number[];
    readonly symmetry?: typeof symmetries[number];
    readonly round?: boolean;
    readonly size?: number;
    readonly tool: typeof tools[number];
    readonly ink: number;
    readonly points: readonly number[];
}
export function computeStroke(original: readonly number[], mark: Stroke): number[] {
    const stroke = mark.snap ? computeSnappedStroke(mark) : mark;
    const { tool, points, ink } = stroke;
    if (!points.length) {
        return original.slice();
    }
    if (tool === 'Fill') {
        return computeFill(original, stroke);
    }
    const grid = original.slice();
    if (tool === 'Ellipse' || tool === 'Rectangle') {
        outline(grid, stroke);
        return grid;
    }
    const path = computePath(stroke);
    const pressure = tool === 'Brush' || tool === 'Eraser' ? stroke.pressures : undefined;
    const progress = tool === 'Brush' && stroke.taper ? computeProgress(path) : undefined;
    for (let index = 0; index < path.length; index++) {
        const previous = Math.max(0, index - 1);
        segment(grid, {
            from: path[previous],
            to: path[index],
            start: pressure?.[previous],
            end: pressure?.[index],
            fromProgress: progress?.[previous],
            toProgress: progress?.[index]
        }, stroke);
    }
    if (stroke.join && (tool === 'Brush' || tool === 'Line')) {
        for (const end of [points[0], points[points.length - 1]]) {
            for (const point of reflections(end, stroke.symmetry)) {
                for (const pixel of computeEndJoin(original, { end, point, ink })) {
                    grid[pixel] = ink;
                }
            }
        }
    }
    return grid;
}

function computePath({ tool, points, curve, steady }: Stroke) {
    if (tool === 'Line') {
        return curve ? computeCurvePath(points) : [points[0], points[points.length - 1]];
    }
    return tool === 'Brush' && steady ? computeSteadyPath(points) : points;
}

function computeFill(original: readonly number[], stroke: Stroke) {
    const seeds = reflections(stroke.points[0], stroke.symmetry);
    const repairs = stroke.tolerance ? computeOutlineGaps(original, stroke.tolerance, 'all pockets') : undefined;
    const grid = original.slice();
    for (const seed of seeds) {
        if (original[seed] === stroke.ink) {
            continue;
        }
        const guarded = repairs && !original[seed];
        if (guarded && repairs.grid[seed]) {
            continue;
        }
        const boundary = guarded ? repairs.grid : original;
        const pocket = floodPixels([seed], (pixel) => boundary[pixel] === original[seed]);
        if (guarded && [...pocket].some((pixel) => neighbours(pixel).includes(-1))) {
            continue;
        }
        for (const pixel of pocket) {
            grid[pixel] = stroke.ink;
        }
        if (!guarded) {
            continue;
        }
        for (const pixel of repairs.gaps) {
            if (neighbours(pixel).some((next) => pocket.has(next))) {
                grid[pixel] = repairs.grid[pixel];
            }
        }
    }
    return grid;
}
