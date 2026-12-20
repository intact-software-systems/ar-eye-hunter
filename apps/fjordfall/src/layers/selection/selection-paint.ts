import { adjacentCell, GRID_SIZE } from '../../drawing/extrusion.ts';
import { type Selection } from './drawing-selection.ts';

interface Projection extends Selection {
    readonly horizontal: boolean;
}

export function hasSideRoot(composite: readonly number[], area: Selection, painted: readonly number[]) {
    const edges = [area.left, area.left + area.width - 1];
    return edges.some((column, face) =>
        painted.some((pixel) => pixel % GRID_SIZE === column && composite[adjacentCell(pixel, face)])
    );
}

export function computePaint(original: readonly number[], area: Projection, source: ReadonlySet<number>) {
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
