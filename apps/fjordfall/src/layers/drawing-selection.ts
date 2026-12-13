import { GRID_SIZE } from '../drawing/extrusion.ts';
import { composeDrawing, type Drawing } from './drawing-layers.ts';

export interface Selection {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    readonly x: number;
    readonly y: number;
    readonly turns: number;
    readonly flip: boolean;
    readonly mode: 'Move' | 'Copy' | 'Erase';
}
export function selectArea(a: number, b: number): Selection {
    const left = Math.min(a % GRID_SIZE, b % GRID_SIZE);
    const top = Math.floor(Math.min(a, b) / GRID_SIZE);
    return {
        left,
        top,
        width: Math.abs(a % GRID_SIZE - b % GRID_SIZE) + 1,
        height: Math.floor(Math.max(a, b) / GRID_SIZE) - top + 1,
        x: left,
        y: top,
        turns: 0,
        flip: false,
        mode: 'Move'
    };
}

function destination(area: Selection, column: number, row: number) {
    let x = area.flip ? area.width - 1 - column : column;
    let y = row;
    for (let turn = 0; turn < area.turns; turn++) {
        const height = turn % 2 ? area.width : area.height;
        [x, y] = [height - 1 - y, x];
    }
    return (area.y + y) * GRID_SIZE + area.x + x;
}
export function transformSelection(drawing: Drawing, id: string, area: Selection) {
    const reject = (error: string) => ({ drawing, error, overwrites: 0 });
    const layer = drawing.layers?.find((l) => l.id === id);
    if (drawing.layers && (!layer?.visible || layer.locked)) {
        return reject('Select a visible, unlocked layer.');
    }
    const original = layer?.grid ?? drawing.grid;
    const grid = original.slice();
    const { left, top, width, height, x, y, mode, turns } = area;
    const right = x + (turns % 2 ? height : width);
    const bottom = y + (turns % 2 ? width : height);
    if (mode !== 'Erase' && (x < 0 || y < 0 || right > GRID_SIZE || bottom > GRID_SIZE)) {
        return reject('Move the selection inside the canvas.');
    }
    const paint = new Map<number, number>();
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const i = (row + top) * GRID_SIZE + col + left;
            if (!original[i]) {
                continue;
            }
            paint.set(destination(area, col, row), original[i]);
            if (mode !== 'Copy') {
                grid[i] = 0;
            }
        }
    }
    if (!paint.size) {
        return reject('Select some paint on this layer.');
    }
    let overwrites = 0;
    if (mode !== 'Erase') {
        for (const [index, ink] of paint) {
            if (grid[index] && grid[index] !== ink) {
                overwrites++;
            }
            grid[index] = ink;
        }
    }
    const result = drawing.layers
        ? composeDrawing(drawing.layers.map((l) => l === layer ? { ...l, grid } : l))
        : { ...drawing, grid };
    return { drawing: result, error: '', overwrites };
}
