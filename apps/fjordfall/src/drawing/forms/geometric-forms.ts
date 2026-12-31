import { computeStroke } from '../board/stroke.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Sketch,
    type Volume
} from '../extrusion.ts';

export interface GeometricForm {
    readonly name: 'Cube' | 'Ball' | 'Cylinder';
    readonly sketch: Sketch;
    readonly fittedFrom?: number;
}

interface GeometricForms {
    readonly forms: readonly GeometricForm[];
    readonly fitWarning?: string;
}

export function geometricForms(base: Sketch): GeometricForms {
    const bounds = computeVolume(base);
    const size = bounds.maxX - bounds.minX + 1;
    if (size < 3 || size !== bounds.maxRow - bounds.minRow + 1) {
        return { forms: [] };
    }
    const square = base.grid.filter(Boolean).length === size ** 2;
    if (!square && !isDisk(base.grid, bounds, size)) {
        return { forms: [] };
    }

    const depth = Math.min(size, MAX_DEPTH);
    const solid = { ...base, depth, overrides: {} };
    const forms: GeometricForm[] = [];
    if (!square) {
        forms.push({ name: 'Cylinder', sketch: solid });
    }
    const grid = depth === size ? base.grid : fitGrid(base.grid, bounds, square);
    const name = square ? 'Cube' : 'Ball';
    if (!grid) {
        return { forms, fitWarning: name + ' would lose paint. Try a drawing up to ' + MAX_DEPTH + ' blocks wide.' };
    }
    const fitted = { ...solid, grid };
    forms.unshift({
        name,
        sketch: square ? fitted : toBall(fitted),
        ...(size > depth ? { fittedFrom: size } : {})
    });
    return { forms };
}

function isDisk(grid: Sketch['grid'], bounds: Volume, size: number) {
    const centre = (size - 1) / 2;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const ink = grid[(bounds.minRow + y) * GRID_SIZE + bounds.minX + x];
            // Allow raster rounding at the rim, never an opening in the body.
            const distance = Math.hypot(x - centre, y - centre);
            if (ink ? distance >= centre + 1 : distance <= centre) {
                return false;
            }
        }
    }
    return true;
}

function fitGrid(grid: Sketch['grid'], bounds: Volume, square: boolean) {
    const { minX, maxX, minRow } = bounds;
    const size = maxX - minX + 1;
    const corner = minRow * GRID_SIZE + minX;
    const diagonal = GRID_SIZE + 1;
    const rim = grid[corner + Math.floor(size / 2)];
    const fill = grid[corner + Math.floor(size / 2) * diagonal];
    function draw(side: number) {
        const start = corner + Math.floor((size - side) / 2) * diagonal;
        const outline = computeStroke(Array(AREA).fill(0), {
            tool: square ? 'Rectangle' : 'Ellipse',
            points: [start, start + (side - 1) * diagonal],
            ink: rim
        });
        return computeStroke(outline, { tool: 'Fill', points: [start + Math.floor(side / 2) * diagonal], ink: fill });
    }

    // Only a uniform fill or a reproducible two-tone outline can shrink without losing painted marks.
    if (!grid.every((ink) => !ink || ink === rim)) {
        const original = draw(size);
        if (!grid.every((ink, pixel) => ink === original[pixel])) {
            return;
        }
    }
    return draw(MAX_DEPTH);
}

function toBall(solid: Sketch): Sketch {
    const { grid, depth } = solid;
    const { minX, minRow } = computeVolume(solid);
    const centre = (depth - 1) / 2;
    const overrides: Record<number, number> = {};
    for (const [pixel, ink] of grid.entries()) {
        if (!ink) {
            continue;
        }
        const x = pixel % GRID_SIZE - minX - centre;
        const y = Math.floor(pixel / GRID_SIZE) - minRow - centre;
        const radiusSquared = (depth / 2) ** 2 - x ** 2 - y ** 2;
        // Retain even the outermost painted pixels on the central slice.
        for (let z = 0; z < Math.floor(centre) && (centre - z) ** 2 > radiusSquared; z++) {
            overrides[pixel + z * AREA] = 0;
            overrides[pixel + (depth - 1 - z) * AREA] = 0;
        }
    }
    return { ...solid, overrides };
}
