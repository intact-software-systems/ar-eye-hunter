import type { inkBounds } from '../layers/selection/drawing-selection.ts';
import { GRID_SIZE } from './extrusion.ts';

export interface Motif {
    readonly top?: readonly string[];
    readonly bottom?: readonly string[];
    readonly left?: readonly string[];
    readonly right?: readonly string[];
}

type Edge = 'top' | 'bottom' | 'left' | 'right';

export type JointPositions = Partial<Record<Edge, number>>;

export interface DrawingJoint {
    readonly edge: Edge;
    readonly anchor: number;
}

const inks: Readonly<Record<string, number>> = {
    W: 1,
    Y: 2,
    O: 3,
    R: 4,
    V: 5,
    B: 6,
    S: 7,
    M: 8,
    G: 9,
    L: 10,
    T: 11,
    A: 12,
    N: 14,
    H: 16
};

interface PartFit {
    readonly anchors: readonly Anchor[];
    readonly scale: number;
}

export function fitPart(canvas: readonly number[], part: Motif, { anchors, scale }: PartFit) {
    for (let size = scale; size > 0; size--) {
        const trial = [...canvas];
        const fits = anchors.every(({ edge, anchor, stem }) => {
            const rows = part[edge] ?? part.left;
            return rows && addMotif(trial, rows, { edge, anchor, stem, size, mirror: edge === 'right' && !part.right });
        });
        if (fits) {
            return trial;
        }
    }
    return undefined;
}

interface Anchor extends DrawingJoint {
    readonly stem: number;
}

export function moveJoint(grid: readonly number[], origin: Anchor, position: number | undefined): Anchor {
    if (position === undefined) {
        return origin;
    }
    const { edge, anchor, stem } = origin;
    const alongTop = edge === 'top' || edge === 'bottom';
    const track = (pixel: number) => alongTop ? pixel % GRID_SIZE : Math.floor(pixel / GRID_SIZE);
    const depth = (pixel: number) => alongTop ? Math.floor(pixel / GRID_SIZE) : pixel % GRID_SIZE;
    const direction = edge === 'top' || edge === 'left' ? 1 : -1;
    let nearest = anchor;
    for (let pixel = 0; pixel < grid.length; pixel++) {
        if (!grid[pixel]) {
            continue;
        }
        const distance = Math.abs(track(pixel) - position);
        const best = Math.abs(track(nearest) - position);
        if (distance < best || (distance === best && direction * (depth(pixel) - depth(nearest)) < 0)) {
            nearest = pixel;
        }
    }
    return { edge, anchor: nearest, stem: stem + Math.abs(depth(nearest) - depth(anchor)) };
}

export function computeAnchors(
    grid: readonly number[],
    bounds: ReturnType<typeof inkBounds>,
    wingHeight: number
): Record<Edge, Anchor> {
    const { left, top, width, height } = bounds;
    const right = left + width - 1;
    const bottom = top + height - 1;
    const columns = Array.from({ length: width }, (_, i) => left + i);
    const rows = Array.from({ length: height }, (_, i) => top + i);
    columns.sort((a, b) => Math.abs(a * 2 - left - right) - Math.abs(b * 2 - left - right));
    rows.sort((a, b) => Math.abs(a * 2 - top - bottom) - Math.abs(b * 2 - top - bottom));
    const leftY = rows.find((y) => grid[y * GRID_SIZE + left])!;
    const rightY = rows.find((y) => grid[y * GRID_SIZE + right])!;
    const above = Math.floor(wingHeight / 2);
    const below = wingHeight - above - 1;
    return {
        top: {
            edge: 'top',
            stem: Math.max(0, top + above - Math.min(leftY, rightY)),
            anchor: top * GRID_SIZE + columns.find((x) => grid[top * GRID_SIZE + x])!
        },
        bottom: {
            edge: 'bottom',
            stem: Math.max(0, Math.max(leftY, rightY) + below - bottom),
            anchor: bottom * GRID_SIZE + columns.find((x) => grid[bottom * GRID_SIZE + x])!
        },
        left: { edge: 'left', stem: 0, anchor: leftY * GRID_SIZE + left },
        right: { edge: 'right', stem: 0, anchor: rightY * GRID_SIZE + right }
    };
}

interface Placement extends Anchor {
    readonly size: number;
    readonly mirror: boolean;
}

function addMotif(canvas: number[], rows: readonly string[], placement: Placement): boolean {
    const { edge, anchor, stem, size, mirror } = placement;
    const width = Math.max(...rows.map((row) => row.length)) * size;
    const height = rows.length * size;
    const halfWidth = Math.floor(width / 2), halfHeight = Math.floor(height / 2);
    const left = anchor % GRID_SIZE +
        { left: -width - stem, right: 1 + stem, top: -halfWidth, bottom: -halfWidth }[edge];
    const top = Math.floor(anchor / GRID_SIZE) +
        { top: -height - stem, bottom: 1 + stem, left: -halfHeight, right: -halfHeight }[edge];
    if (left < 0 || top < 0 || left + width > GRID_SIZE || top + height > GRID_SIZE) {
        return false;
    }
    if (!connectStem(canvas, rows, placement)) {
        return false;
    }
    for (let y = 0; y < height; y++) {
        const row = rows[Math.floor(y / size)];
        for (let x = 0; x < width; x++) {
            const ink = inks[row[Math.floor((mirror ? width - 1 - x : x) / size)]];
            if (!ink) {
                continue;
            }
            const pixel = (top + y) * GRID_SIZE + left + x;
            if (canvas[pixel]) {
                return false;
            }
            canvas[pixel] = ink;
        }
    }
    return true;
}

function connectStem(canvas: number[], rows: readonly string[], { edge, anchor, stem }: Anchor) {
    const step = { top: -GRID_SIZE, bottom: GRID_SIZE, left: -1, right: 1 }[edge];
    const seam = rows[edge === 'top' ? rows.length - 1 : edge === 'bottom' ? 0 : Math.floor(rows.length / 2)];
    const colour = [...seam].find((code) => inks[code] && code !== 'N');
    for (let p = 1; p <= stem; p++) {
        const pixel = anchor + p * step;
        if (canvas[pixel]) {
            return false;
        }
        canvas[pixel] = colour ? inks[colour] : inks.S;
    }
    return true;
}
