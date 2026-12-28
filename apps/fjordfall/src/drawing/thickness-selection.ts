import { selectArea } from '../layers/selection/drawing-selection.ts';
import { AREA, GRID_SIZE } from './extrusion.ts';
import { computeRoundSections, type ColumnThickness } from './forms/round-sections.ts';
import { floodPixels } from './outline-regions.ts';

export interface ThicknessSelectionEdit {
    readonly mode: 'Pick' | 'Add' | 'Remove';
    readonly start: number;
    readonly end: number;
}

export interface ThicknessAction {
    readonly pixels: readonly number[];
    readonly thickness: ColumnThickness['kind'] | 'Reset';
}

export function computeThicknessSelection(
    grid: readonly number[],
    current: readonly number[],
    edit: ThicknessSelectionEdit
): readonly number[] {
    const { mode, start, end } = edit;
    if (![start, end].every((pixel) => Number.isInteger(pixel) && pixel >= 0 && pixel < AREA)) {
        return current;
    }
    if (mode === 'Pick') {
        return grid[start] ? [...floodPixels([start], (pixel) => grid[pixel] === grid[start])] : current;
    }
    const selected = new Set(current.filter((pixel) => grid[pixel]));
    const { left, top, width, height } = selectArea(start, end);
    for (let row = top; row < top + height; row++) {
        for (let column = left; column < left + width; column++) {
            const pixel = row * GRID_SIZE + column;
            if (mode === 'Add' && grid[pixel]) {
                selected.add(pixel);
            }
            else if (mode === 'Remove') {
                selected.delete(pixel);
            }
        }
    }
    return [...selected];
}

export function computeThickness(
    grid: readonly number[],
    previous: Readonly<Record<number, ColumnThickness>> | undefined,
    action: ThicknessAction
) {
    const pixels = new Set(action.pixels.filter((pixel) => Number.isInteger(pixel) && grid[pixel]));
    if (!pixels.size) {
        return previous;
    }
    const result = { ...previous };
    const kind = action.thickness;
    if (kind === 'Tube') {
        // Freeze the selected section so later adjacent edits cannot change another tube.
        const { widths, diameter } = computeRoundSections(grid.map((ink, pixel) => pixels.has(pixel) ? ink : 0));
        for (const pixel of pixels) {
            result[pixel] = { kind, width: widths[pixel], diameter };
        }
    }
    else if (kind === 'Reset') {
        for (const pixel of pixels) {
            delete result[pixel];
        }
    }
    else {
        const profile = { kind };
        for (const pixel of pixels) {
            result[pixel] = profile;
        }
    }
    return Object.keys(result).length ? result : undefined;
}
