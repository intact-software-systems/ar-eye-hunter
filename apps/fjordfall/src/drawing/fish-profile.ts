import { AREA, GRID_SIZE, type Sketch, type Volume } from './extrusion.ts';

interface Column {
    x: number;
    top: number;
    bottom: number;
}

function tailRoot(columns: Column[]) {
    const inner = columns.slice(Math.ceil(columns.length * .62), Math.floor(columns.length * .9));
    const neck = inner.reduce((a, b) => a.bottom - a.top <= b.bottom - b.top ? a : b);
    const fan = columns.slice(columns.indexOf(neck) + 1);
    return fan.some((c) => c.top < neck.top && c.bottom > neck.bottom && c.bottom - c.top >= neck.bottom - neck.top + 2)
        ? neck.x
        : undefined;
}

function eyePixel(sketch: Sketch, volume: Volume, columns: Column[]) {
    const ink = new Uint8Array(AREA);
    volume.cells.forEach((value, i) => {
        if (value) {
            ink[i % AREA] = value;
        }
    });
    function brightness(id: number) {
        const rgb = parseInt(sketch.palette[id - 1].colour.slice(1), 16);
        return .299 * (rgb >> 16) + .587 * ((rgb >> 8) & 255) + .114 * (rgb & 255);
    }
    for (const { x, top, bottom } of columns.slice(0, Math.ceil(columns.length * .32))) {
        if (x === 0 || x === GRID_SIZE - 1) {
            continue;
        }
        for (let y = top + 1; y < bottom; y++) {
            const i = y * GRID_SIZE + x;
            const border = ink[i - 1];
            if (
                border && ink[i] && ink[i + 1] === border && ink[i - GRID_SIZE] === border &&
                ink[i + GRID_SIZE] === border && Math.abs(brightness(ink[i]) - brightness(border)) >= 80
            ) {
                return i;
            }
        }
    }
}

export function fishProfile(sketch: Sketch, volume: Volume) {
    const width = volume.maxX - volume.minX + 1;
    if (width < 9 || width <= volume.maxRow - volume.minRow + 1) {
        return;
    }
    const columns = Array.from({ length: width }, (_, i) => ({ x: volume.minX + i, top: GRID_SIZE, bottom: -1 }));
    volume.cells.forEach((ink, i) => {
        if (!ink) {
            return;
        }
        const column = columns[i % GRID_SIZE - volume.minX];
        const y = Math.floor(i % AREA / GRID_SIZE);
        column.top = Math.min(column.top, y);
        column.bottom = Math.max(column.bottom, y);
    });
    if (columns.some((c) => c.bottom < 0)) {
        return;
    }
    const right = tailRoot(columns);
    const left = tailRoot([...columns].reverse());
    if ((left === undefined) === (right === undefined)) {
        return;
    }
    if (left !== undefined) {
        columns.reverse();
    }
    const neck = (right ?? left)!;
    const body = columns.slice(0, columns.findIndex((c) => c.x === neck));
    const shoulder = body[Math.floor(body.length * .35)];
    const base = Math.min(shoulder.top, body.at(-1)!.top);
    const fin = body.slice(Math.floor(body.length * .35)).filter((c) => c.top < base);
    const eye = eyePixel(sketch, volume, columns);
    return { head: left === undefined ? 'Left' : 'Right', neck, eye, base, fin };
}
