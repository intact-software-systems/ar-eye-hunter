import { computeStroke } from '../drawing/board/stroke.ts';
import { AREA, GRID_SIZE } from '../drawing/extrusion.ts';

export interface FacePoint {
    readonly block: number;
    readonly face: number;
}
export interface SelectionStroke {
    readonly tool: 'Brush' | 'Rectangle' | 'Lasso';
    readonly points: readonly number[];
}

export function computeMask({ tool, points }: SelectionStroke) {
    const blank = Array<number>(AREA).fill(0);
    if (!points.length) {
        return blank;
    }
    if (tool === 'Brush') {
        return computeStroke(blank, { tool, points, ink: 1 });
    }
    if (tool === 'Rectangle') {
        const start = points[0], end = points[points.length - 1];
        const left = Math.min(start % GRID_SIZE, end % GRID_SIZE), right = Math.max(start % GRID_SIZE, end % GRID_SIZE);
        const top = Math.floor(Math.min(start, end) / GRID_SIZE), bottom = Math.floor(Math.max(start, end) / GRID_SIZE);
        for (let y = top; y <= bottom; y++) {
            blank.fill(1, y * GRID_SIZE + left, y * GRID_SIZE + right + 1);
        }
        return blank;
    }
    const polygon = [...points, points[0]];
    const mask = computeStroke(blank, { tool: 'Pencil', points: polygon, ink: 1 });
    for (let row = 0; row < GRID_SIZE; row++) {
        const crossings: number[] = [];
        for (let i = 1; i < polygon.length; i++) {
            const a = polygon[i - 1], b = polygon[i];
            const y1 = Math.floor(a / GRID_SIZE), y2 = Math.floor(b / GRID_SIZE);
            if ((y1 > row) !== (y2 > row)) {
                crossings.push(a % GRID_SIZE + (row - y1) * (b % GRID_SIZE - a % GRID_SIZE) / (y2 - y1));
            }
        }
        crossings.sort((a, b) => a - b);
        for (let i = 1; i < crossings.length; i += 2) {
            mask.fill(1, row * GRID_SIZE + Math.ceil(crossings[i - 1]), row * GRID_SIZE + Math.floor(crossings[i]) + 1);
        }
    }
    return mask;
}

export function computeFaceMask(
    tool: SelectionStroke['tool'],
    hits: readonly FacePoint[]
) {
    const { block, face } = hits[0];
    const x = block % GRID_SIZE, row = Math.floor(block % AREA / GRID_SIZE), layer = Math.floor(block / AREA);
    const points = hits.map(({ block }) => {
        if (face < 2) {
            return Math.floor(block / GRID_SIZE);
        }
        if (face < 4) {
            return block % GRID_SIZE + Math.floor(block / AREA) * GRID_SIZE;
        }
        return block % AREA;
    });
    const mask = computeMask({ tool, points });
    const blocks: number[] = [];
    for (let i = 0; i < AREA; i++) {
        if (!mask[i]) {
            continue;
        }
        if (face < 2) {
            blocks.push(i * GRID_SIZE + x);
        }
        else if (face < 4) {
            blocks.push(i % GRID_SIZE + row * GRID_SIZE + Math.floor(i / GRID_SIZE) * AREA);
        }
        else {
            blocks.push(i + layer * AREA);
        }
    }
    return blocks;
}
