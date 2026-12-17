import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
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
        flip: false,
        mode: 'Move'
    };
}

export function selectLasso(points: readonly number[]): Selection {
    const mask = computeMask({ tool: 'Lasso', points });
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
    if (![...source].some((pixel) => original[pixel])) {
        return reject('Select some paint on this layer.');
    }
    let paint = new Map<number, number>();
    if (area.mode !== 'Erase') {
        const error = resolveDestinationError(area);
        if (error) {
            return reject(error);
        }
        paint = computePaint(original, area, source);
        if (!paint.size) {
            return reject('Make it bigger to keep some paint.');
        }
    }
    const grid = original.slice();
    if (area.mode !== 'Copy') {
        for (const pixel of source) {
            grid[pixel] = 0;
        }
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
    const source = new Set<number>();
    for (let row = 0; row < area.height; row++) {
        for (let column = 0; column < area.width; column++) {
            const pixel = (area.top + row) * GRID_SIZE + area.left + column;
            if (!area.mask || area.mask[pixel]) {
                source.add(pixel);
            }
        }
    }
    return source;
}

function resolveDestinationError(area: Selection) {
    const { scaledWidth, scaledHeight, x, y, turns } = area;
    if (![scaledWidth, scaledHeight].every((value) => Number.isInteger(value) && value >= 1 && value <= GRID_SIZE)) {
        return 'Choose a size from 1 to 64 pixels.';
    }
    const right = x + (turns % 2 ? scaledHeight : scaledWidth);
    const bottom = y + (turns % 2 ? scaledWidth : scaledHeight);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || right > GRID_SIZE || bottom > GRID_SIZE) {
        return 'Move the selection inside the canvas.';
    }
    return '';
}

function computePaint(original: readonly number[], area: Selection, source: ReadonlySet<number>) {
    const paint = new Map<number, number>();
    const { scaledWidth, scaledHeight, width, height } = area;
    for (let row = 0; row < scaledHeight; row++) {
        const sourceRow = area.top + Math.floor((row + .5) * height / scaledHeight);
        for (let column = 0; column < scaledWidth; column++) {
            // Sample pixel centres so resizing never blends palette entries.
            const sourceColumn = area.left + Math.floor((column + .5) * width / scaledWidth);
            const pixel = sourceRow * GRID_SIZE + sourceColumn;
            if (original[pixel] && source.has(pixel)) {
                paint.set(destinationPixel(area, column, row), original[pixel]);
            }
        }
    }
    return paint;
}

function destinationPixel(area: Selection, column: number, row: number) {
    let x = area.flip ? area.scaledWidth - 1 - column : column;
    let y = row;
    for (let turn = 0; turn < area.turns; turn++) {
        const height = turn % 2 ? area.scaledWidth : area.scaledHeight;
        [x, y] = [height - 1 - y, x];
    }
    return (area.y + y) * GRID_SIZE + area.x + x;
}
