import {
    AREA,
    GRID_SIZE,
    type Sketch
} from '../extrusion.ts';
import { floodPixels } from '../outline-regions.ts';
import { computeRoundSections } from './round-sections.ts';

interface BodyRow {
    readonly y: number;
    readonly left: number;
    readonly right: number;
    readonly width: number;
    readonly painted: number;
}

interface ArmProfile extends ReturnType<typeof computeRoundSections> {
    readonly rootY: number;
    readonly centreX: number;
}

export function computeDrawnProfile(block: Sketch, body: ReadonlySet<number>, depth: number): Sketch | undefined {
    const rows = computeBodyRows(body);
    const roof = resolveRoof(rows);
    const arms = roof ? undefined : resolveArms(rows, block.grid);
    if (!roof && !arms) {
        return;
    }
    const overrides: Record<number, number> = {};
    for (const [pixel, ink] of block.grid.entries()) {
        if (!ink) {
            continue;
        }
        const y = Math.floor(pixel / GRID_SIZE);
        let trim = Math.floor((depth - 1) / 2);
        let shift = 0;
        if (roof && body.has(pixel)) {
            trim = y <= roof.y ? 0 : Math.max(1, Math.round(depth / 8));
        }
        if (arms) {
            const width = Math.max(2, arms.widths[pixel] * Math.min(1, depth / arms.diameter));
            trim = Math.max(0, Math.floor((depth - width) / 2));
            // Move at most one layer per pixel in either direction so even thin curls stay joined.
            const spread = Math.min(trim, Math.max(0, (y - arms.rootY) / 2));
            const offset = (pixel % GRID_SIZE - arms.centreX) / 2;
            shift = Math.round(Math.max(-spread, Math.min(spread, offset)));
        }
        for (let z = 0; z < trim + shift; z++) {
            overrides[pixel + z * AREA] = 0;
        }
        for (let z = depth - trim + shift; z < depth; z++) {
            overrides[pixel + z * AREA] = 0;
        }
    }
    return { ...block, depth, overrides };
}

// Judge the main body across paint colours so detached accents cannot flatten it.
export function largestBody(grid: readonly number[]) {
    const seen = new Set<number>();
    let largest = new Set<number>();
    for (const [pixel, ink] of grid.entries()) {
        if (!ink || seen.has(pixel)) {
            continue;
        }
        const body = floodPixels([pixel], (i) => Boolean(grid[i]));
        for (const member of body) {
            seen.add(member);
        }
        if (body.size > largest.size) {
            largest = body;
        }
    }
    return largest;
}

function computeBodyRows(body: ReadonlySet<number>): BodyRow[] {
    const columns = Array.from({ length: GRID_SIZE }, () => new Set<number>());
    for (const pixel of body) {
        columns[Math.floor(pixel / GRID_SIZE)].add(pixel % GRID_SIZE);
    }
    const rows: BodyRow[] = [];
    for (const [y, painted] of columns.entries()) {
        if (painted.size) {
            const left = Math.min(...painted), right = Math.max(...painted);
            rows.push({ y, left, right, width: right - left + 1, painted: painted.size });
        }
    }
    return rows;
}

// Require a filled pitch widening on both sides above a sustained run of straight walls.
function resolveRoof(rows: readonly BodyRow[]) {
    // A door brush may cross the baseline by a pixel or two.
    const base = rows.slice(-3).findLast((row) => row.width >= 9);
    if (!base) {
        return;
    }
    const bottom = rows.indexOf(base);
    let wall = bottom;
    while (wall > 0 && rows[wall - 1].left === base.left && rows[wall - 1].right === base.right) {
        wall--;
    }
    if (wall < 3 || bottom - wall < 4 || rows.slice(wall, bottom + 1).some((row) => row.painted < base.width * .7)) {
        return;
    }
    const eave = rows[wall - 1];
    if (eave.left > base.left + 2 || eave.right < base.right - 2) {
        return;
    }
    const pitch = rows.slice(0, wall);
    const filled = pitch.every((row) => row.painted >= row.width * .75);
    const left = new Set(pitch.filter((row) => row.left > base.left).map((row) => row.left));
    const right = new Set(pitch.filter((row) => row.right < base.right).map((row) => row.right));
    if (filled && left.size >= 3 && right.size >= 3 && rows[0].width < base.width * .6) {
        return eave.width < base.width ? rows[wall] : eave;
    }
}

// A broad, rounded head narrows into separate strokes. Square decorations may touch the head.
function resolveArms(rows: readonly BodyRow[], grid: Sketch['grid']): ArmProfile | undefined {
    const widest = Math.max(...rows.map((row) => row.painted));
    const head = rows.find((row) => row.painted === widest);
    if (!head || widest < 10) {
        return;
    }
    const curved = new Set(rows.filter((row) => row.y < head.y && row.painted >= widest / 2).map((row) => row.width));
    const roots = rows.find((row) => row.y > head.y && row.painted <= widest * .7 && row.painted < row.width);
    if (curved.size >= 3 && roots && rows.filter((row) => row.y >= roots.y && row.painted < row.width).length >= 4) {
        return { ...computeRoundSections(grid), rootY: roots.y, centreX: (head.left + head.right) / 2 };
    }
}
