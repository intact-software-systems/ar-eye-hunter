import { adjacentCell, AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { floodPixels } from '../../drawing/outline-regions.ts';
import { computeMask } from '../../parts/selection-mask.ts';
import { composeDrawing, type Drawing } from '../drawing-layers.ts';

export interface Selection {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    readonly mask?: readonly number[];
    readonly scaledWidth: number;
    readonly scaledHeight: number;
    readonly x: number;
    readonly y: number;
    readonly turns: number;
    readonly bend: number;
    readonly flip: boolean;
    readonly mode: 'Move' | 'Copy' | 'Erase';
}

export interface SelectionTransform {
    readonly drawing: Drawing;
    readonly error: string;
    readonly overwrites: number;
    readonly source: ReadonlySet<number>;
    readonly destination: ReadonlySet<number>;
}

export function selectArea(a: number, b: number): Selection {
    const left = Math.min(a % GRID_SIZE, b % GRID_SIZE);
    const top = Math.floor(Math.min(a, b) / GRID_SIZE);
    const width = Math.abs(a % GRID_SIZE - b % GRID_SIZE) + 1;
    const height = Math.floor(Math.max(a, b) / GRID_SIZE) - top + 1;
    return {
        left,
        top,
        width,
        height,
        scaledWidth: width,
        scaledHeight: height,
        x: left,
        y: top,
        turns: 0,
        bend: 0,
        flip: false,
        mode: 'Move'
    };
}

export function selectLasso(points: readonly number[]): Selection {
    const mask = computeMask({ tool: 'Lasso', points });
    return { ...inkBounds(mask), mask };
}

export function selectPart(grid: readonly number[], point: number): Selection | undefined {
    if (!grid[point]) {
        return;
    }
    const part = floodPixels([point], (pixel) => !!grid[pixel]);
    const mask = grid.map((_, pixel) => Number(part.has(pixel)));
    return { ...inkBounds(mask), mask };
}

export function inkBounds(grid: readonly number[]) {
    let left = GRID_SIZE, top = GRID_SIZE, right = 0, bottom = 0;
    grid.forEach((ink, i) => {
        if (!ink) {
            return;
        }
        left = Math.min(left, i % GRID_SIZE);
        right = Math.max(right, i % GRID_SIZE);
        top = Math.min(top, Math.floor(i / GRID_SIZE));
        bottom = Math.floor(i / GRID_SIZE);
    });
    return left === GRID_SIZE
        ? selectArea(0, AREA - 1)
        : selectArea(top * GRID_SIZE + left, bottom * GRID_SIZE + right);
}

export function transformSelection(drawing: Drawing, id: string, area: Selection): SelectionTransform {
    const source = computeSource(area);
    const destination = new Set<number>();
    const reject = (error: string) => ({ drawing, error, overwrites: 0, source, destination });
    const layer = drawing.layers?.find((candidate) => candidate.id === id);
    if (drawing.layers && (!layer?.visible || layer.locked)) {
        return reject('Select a visible, unlocked layer.');
    }
    const original = layer?.grid ?? drawing.grid;
    const painted = [...source].filter((pixel) => original[pixel]);
    if (!painted.length) {
        return reject('Select some paint on this layer.');
    }
    const error = area.mode === 'Erase' ? '' : resolveDestinationError(area);
    if (error) {
        return reject(error);
    }
    // A bend needs at least one strip between its fixed ends.
    const horizontal = area.scaledWidth >= 3 &&
        (area.scaledHeight < 3 || (!!layer && !!area.bend && hasSideRoot(drawing.grid, area, painted)));
    const paint = computePaint(original, { ...area, horizontal }, source);
    if (!paint) {
        return reject('Reduce the bend or move the selection inside the canvas.');
    }
    if (area.mode !== 'Erase' && !paint.size) {
        return reject('Make it bigger to keep some paint.');
    }
    const grid = original.slice();
    if (area.mode !== 'Copy') {
        painted.forEach((pixel) => {
            grid[pixel] = 0;
        });
    }
    let overwrites = 0;
    for (const [pixel, ink] of paint) {
        destination.add(pixel);
        if (grid[pixel] && grid[pixel] !== ink) {
            overwrites++;
        }
        grid[pixel] = ink;
    }
    const result = drawing.layers
        ? composeDrawing(drawing.layers.map((candidate) => candidate === layer ? { ...candidate, grid } : candidate))
        : { ...drawing, grid };
    return { drawing: result, error: '', overwrites, source, destination };
}

function computeSource(area: Selection) {
    const start = area.top * GRID_SIZE + area.left;
    const end = start + (area.height - 1) * GRID_SIZE + area.width - 1;
    const mask = area.mask ?? computeMask({ tool: 'Rectangle', points: [start, end] });
    const source = new Set<number>();
    for (let pixel = start; pixel <= end; pixel++) {
        if (mask[pixel]) {
            source.add(pixel);
        }
    }
    return source;
}

function resolveDestinationError(area: Selection) {
    if (!Number.isSafeInteger(area.bend)) {
        return 'Choose a bend in whole pixels.';
    }
    const { scaledWidth, scaledHeight, x, y, turns } = area;
    if (![scaledWidth, scaledHeight].every((value) => Number.isInteger(value) && value >= 1 && value <= GRID_SIZE)) {
        return 'Choose a size from 1 to 64 pixels.';
    }
    const [width, height] = turns % 2 ? [scaledHeight, scaledWidth] : [scaledWidth, scaledHeight];
    if (
        !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x + width > GRID_SIZE ||
        y + height > GRID_SIZE
    ) {
        return 'Move the selection inside the canvas.';
    }
    return '';
}

interface Projection extends Selection {
    readonly horizontal: boolean;
}

function hasSideRoot(composite: readonly number[], area: Selection, painted: readonly number[]) {
    const edges = [area.left, area.left + area.width - 1];
    return edges.some((column, face) =>
        painted.some((pixel) => pixel % GRID_SIZE === column && composite[adjacentCell(pixel, face)])
    );
}

function computePaint(original: readonly number[], area: Projection, source: ReadonlySet<number>) {
    const paint = new Map<number, number>();
    if (area.mode === 'Erase') {
        return paint;
    }
    const { scaledWidth, scaledHeight, width, height } = area;
    for (let i = 0; i < scaledWidth * scaledHeight; i++) {
        const row = Math.floor(i / scaledWidth);
        const column = i % scaledWidth;
        // Sample pixel centres so resizing never blends palette entries.
        const sourceRow = area.top + Math.floor((row + .5) * height / scaledHeight);
        const sourceColumn = area.left + Math.floor((column + .5) * width / scaledWidth);
        const pixel = sourceRow * GRID_SIZE + sourceColumn;
        if (!original[pixel] || !source.has(pixel)) {
            continue;
        }
        const destination = destinationPixel(area, column, row);
        if (destination === undefined) {
            return;
        }
        paint.set(destination, original[pixel]);
    }
    return paint;
}

function bendOffset(bend: number, span: number, position: number) {
    const last = span - 1;
    // Both centre strips get the full bend. One or two strips have only fixed ends.
    const peak = Math.max(1, Math.floor(last * last / 4));
    return Math.sign(bend) * Math.round(Math.abs(bend) * position * (last - position) / peak);
}

function destinationPixel(area: Projection, column: number, row: number) {
    let x = area.flip ? area.scaledWidth - 1 - column : column;
    let y = row;
    if (area.horizontal) {
        y += bendOffset(area.bend, area.scaledWidth, column);
    }
    else {
        x += bendOffset(area.bend, area.scaledHeight, row);
    }
    let width = area.scaledWidth;
    let height = area.scaledHeight;
    for (let turn = 0; turn < area.turns; turn++) {
        [x, y] = [height - 1 - y, x];
        [width, height] = [height, width];
    }
    x += area.x;
    y += area.y;
    if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) {
        return;
    }
    return y * GRID_SIZE + x;
}
