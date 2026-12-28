import { adjacentCell, AREA, GRID_SIZE, MAX_DEPTH, type Volume } from '../../drawing/extrusion.ts';

interface Spin {
    readonly blocks: readonly number[];
    readonly center: number;
    readonly face: number;
    readonly volume: Volume;
    readonly moving: ReadonlySet<number>;
}

export function isSpinSupported({ blocks, center, face, volume, moving }: Spin) {
    // Project each plane perpendicular to the axle onto column and row.
    const across = face < 2 ? GRID_SIZE : 1;
    const down = face < 4 ? AREA : GRID_SIZE;
    const height = face < 4 ? MAX_DEPTH : GRID_SIZE;
    const column = (block: number) => Math.floor(block / across) % GRID_SIZE;
    const row = (block: number) => Math.floor(block / down) % height;
    const cx = column(center), cy = row(center);
    const copy = new Set(blocks);
    const pads = [];
    let radius = 0;
    for (const block of blocks) {
        const support = adjacentCell(block, face ^ 1);
        if (support < 0 || support >= volume.cells.length || copy.has(support)) {
            continue;
        }
        const x = column(block) - cx, y = row(block) - cy;
        if (!x && !y && volume.cells[support] && !moving.has(support)) {
            return true;
        }
        const start = support - column(block) * across - row(block) * down;
        pads.push({ x, y, start });
        radius = Math.max(radius, Math.hypot(x, y));
    }

    // Each square face contains a disc of radius 1/2. At a sample the centres must
    // be less than 7/8 apart. Even the outer rim travels at most 1/8 of a block
    // to the nearest sample, so the discs still overlap between samples.
    function overlaps(start: number, u: number, v: number) {
        for (let x = Math.max(0, Math.floor(u)); x <= Math.ceil(u) && x < GRID_SIZE; x++) {
            for (let y = Math.max(0, Math.floor(v)); y <= Math.ceil(v) && y < height; y++) {
                const block = start + x * across + y * down;
                if (
                    (x - u) ** 2 + (y - v) ** 2 < (7 / 8) ** 2 &&
                    volume.cells[block] && !moving.has(block) && !volume.cells[adjacentCell(block, face)]
                ) {
                    return true;
                }
            }
        }
        return false;
    }
    const steps = Math.ceil(8 * Math.PI * radius);
    for (let i = 0; i < steps; i++) {
        const angle = i * 2 * Math.PI / steps;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        if (!pads.some(({ x, y, start }) => overlaps(start, cx + x * cos - y * sin, cy + x * sin + y * cos))) {
            return false;
        }
    }
    return steps > 0;
}
