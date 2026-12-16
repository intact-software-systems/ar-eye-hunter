import { computeLooseMounts } from '../drawing/block-mount.ts';
import {
    adjacentCell,
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Volume
} from '../drawing/extrusion.ts';
import {
    sameFinish,
    withFaceFinishes,
    withFacePaint
} from '../materials/face-paint.ts';
import { resolvePaintFinish } from '../materials/finish-area.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { ObjectPart } from './part-selection.ts';

export const sides = ['Top', 'Bottom', 'Left', 'Right', 'Front'] as const;
interface Assembly {
    readonly base: WorldObject;
    readonly donor: WorldObject;
    readonly side: typeof sides[number];
    readonly divisor: 1 | 2 | 4;
    readonly id: string;
}

function coordinates(block: number) {
    return [block % GRID_SIZE, Math.floor(block % AREA / GRID_SIZE), Math.floor(block / AREA)];
}
const strides = [1, GRID_SIZE, AREA];
const limits = [GRID_SIZE, GRID_SIZE, MAX_DEPTH];

function sample(donor: WorldObject, divisor: number) {
    const volume = computeVolume(donor.sketch);
    const hidden = new Set(donor.parts?.filter((part) => part.hidden).flatMap((part) => part.blocks));
    const samples = new Map<number, number>();
    const min = [...limits];
    volume.cells.forEach((ink, source) => {
        if (ink && !hidden.has(source)) {
            coordinates(source).forEach((value, i) => min[i] = Math.min(min[i], value));
        }
    });
    volume.cells.forEach((ink, source) => {
        if (!ink || hidden.has(source)) {
            return;
        }
        const [x, y, z] = coordinates(source).map((value, axis) => Math.floor((value - min[axis]) / divisor));
        samples.set(x + y * GRID_SIZE + z * AREA, source);
    });
    return { samples, cells: volume.cells };
}

// Slide the copy inward until the first pair of occupied blocks share a face.
function fit(volume: Volume, samples: Map<number, number>, side: Assembly['side']) {
    const axis = side === 'Front' ? 2 : side === 'Left' || side === 'Right' ? 0 : 1;
    const sign = side === 'Left' || side === 'Top' ? -1 : 1;
    const stride = strides[axis];
    const surface = new Map<number, number>();
    volume.cells.forEach((ink, block) => {
        if (!ink) {
            return;
        }
        const distance = coordinates(block)[axis];
        const ray = block - distance * stride;
        surface.set(ray, Math.max(surface.get(ray) ?? -Infinity, sign * distance));
    });

    const size = [0, 0, 0];
    const leading = new Map<number, number>();
    for (const block of samples.keys()) {
        const position = coordinates(block);
        position.forEach((value, i) => size[i] = Math.max(size[i], value + 1));
        const ray = block - position[axis] * stride;
        leading.set(ray, Math.min(leading.get(ray) ?? Infinity, sign * position[axis]));
    }
    for (const start of attachmentPoints(volume, size, axis)) {
        let shift = -Infinity;
        for (const [ray, distance] of leading) {
            const edge = surface.get(start + ray);
            if (edge !== undefined) {
                shift = Math.max(shift, edge + 1 - distance);
            }
        }
        const offset = sign * shift;
        if (Number.isFinite(offset) && offset >= 0 && offset + size[axis] <= limits[axis]) {
            return start + offset * stride;
        }
    }
}

function attachmentPoints(volume: Volume, size: number[], axis: number) {
    const centre = [volume.minX + volume.maxX, volume.minRow + volume.maxRow, volume.minZ + volume.maxZ];
    const [a, b] = [0, 1, 2].filter((i) => i !== axis);
    const points = [];
    for (let i = 0; i <= limits[a] - size[a]; i++) {
        for (let j = 0; j <= limits[b] - size[b]; j++) {
            const dx = 2 * i + size[a] - 1 - centre[a];
            const dy = 2 * j + size[b] - 1 - centre[b];
            points.push({ start: i * strides[a] + j * strides[b], distance: dx * dx + dy * dy });
        }
    }
    return points.sort((left, right) => left.distance - right.distance).map((point) => point.start);
}

function joinPaint({ base, donor }: Assembly, copy: ReturnType<typeof sample>, start: number) {
    const sketch = base.sketch;
    const { grid } = sketch;
    const cells = new Uint8Array(AREA * MAX_DEPTH);
    cells.set(computeVolume(sketch).cells);
    const overrides = { ...sketch.overrides };
    const inks = { ...sketch.faceInks };
    const finishes = { ...sketch.faceFinishes };
    let depth = sketch.depth;
    for (const [block, source] of copy.samples) {
        const target = start + block;
        depth = Math.max(depth, 1 + Math.floor(target / AREA));
        const ink = copy.cells[source];
        cells[target] = ink;
        overrides[target] = ink;
    }
    for (const [block, source] of copy.samples) {
        const target = start + block;
        const ink = cells[target];
        for (let face = 0; face < 6; face++) {
            const from = source * 6 + face;
            const to = target * 6 + face;
            const colour = donor.sketch.faceInks?.[from];
            if (colour) {
                inks[to] = colour;
            }
            const finish = donor.sketch.faceFinishes?.[from];
            if (finish) {
                finishes[to] = finish;
            }
            else if (!cells[adjacentCell(target, face)] && !sameFinish(base, donor, colour ?? ink)) {
                finishes[to] = resolvePaintFinish(donor, colour ?? ink);
            }
        }
    }
    for (let i = sketch.depth * AREA; i < depth * AREA; i++) {
        if (grid[i % AREA] && !cells[i]) {
            overrides[i] = 0;
        }
    }
    const painted = withFacePaint({ ...sketch, depth, overrides }, inks);
    return withFaceFinishes(painted, finishes);
}

function partName(name: string, parts: readonly ObjectPart[] = []) {
    const letters = Array.from(name.trim());
    const names = new Set(parts.map((part) => part.name));
    let candidate = letters.slice(0, 48).join('');
    for (let n = 2; names.has(candidate); n++) {
        const suffix = ' (' + n + ')';
        candidate = letters.slice(0, 48 - suffix.length).join('') + suffix;
    }
    return candidate;
}

export function assemble(request: Assembly): WorldObject | string {
    const { base, donor, side, divisor, id } = request;
    const volume = computeVolume(base.sketch);
    if (base.parts?.some((part) => part.hidden)) {
        return 'Show hidden parts on this drawing before combining.';
    }
    if (base.parts?.some((part) => part.id === id)) {
        return 'Reopen Combine to create a new part.';
    }
    if (volume.hidden) {
        return 'Restore hidden depth edits before combining.';
    }
    if ((base.parts?.length ?? 0) >= 32) {
        return 'This drawing already has 32 parts.';
    }
    const copy = sample(donor, divisor);
    if (!copy.samples.size) {
        return 'Choose a drawing with visible blocks.';
    }
    const start = fit(volume, copy.samples, side);
    if (start === undefined) {
        return 'This does not fit here. Try a smaller size or another side.';
    }
    const sketch = joinPaint(request, copy, start);
    const mounts = computeLooseMounts(base, computeVolume(sketch).cells);
    if (mounts.needsFace || mounts.needsFin) {
        return 'This would cover a face or fin. Try another side.';
    }
    const blocks = Array.from(copy.samples.keys(), (block) => start + block);
    const part: ObjectPart = {
        id,
        name: partName(donor.name, base.parts),
        blocks,
        pivot: blocks[Math.floor(blocks.length / 2)],
        locked: false,
        hidden: false,
        ability: 'Manual',
        axis: 'y',
        travel: 3,
        light: donor.light
    };
    return { ...base, sketch, parts: [...base.parts ?? [], part] };
}
