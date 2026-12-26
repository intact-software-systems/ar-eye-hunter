import {
    AREA,
    GRID_SIZE,
    MAX_DEPTH,
    type Volume
} from '../../drawing/extrusion.ts';
import type { Assembly } from './invention.ts';

export const outward = { Left: 0, Right: 1, Top: 2, Bottom: 3, Front: 5 };

export function coordinates(block: number) {
    return [block % GRID_SIZE, Math.floor(block % AREA / GRID_SIZE), Math.floor(block / AREA)];
}

const strides = [1, GRID_SIZE, AREA];

const limits = [GRID_SIZE, GRID_SIZE, MAX_DEPTH];

// Slide the copy inward until the first pair of occupied blocks share a face.
export function fitAttachment(volume: Volume, samples: Map<number, number>, { side, offset = [0, 0] }: Assembly) {
    const face = outward[side];
    const axis = Math.floor(face / 2);
    const sign = face % 2 ? 1 : -1;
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
    function seat(start: number) {
        let shift = -Infinity;
        for (const [ray, distance] of leading) {
            const edge = surface.get(start + ray);
            if (edge !== undefined) {
                shift = Math.max(shift, edge + 1 - distance);
            }
        }
        const origin = sign * shift;
        if (origin >= 0 && origin + size[axis] <= limits[axis]) {
            return start + origin * stride;
        }
    }
    for (const start of attachmentPoints(volume, size, axis)) {
        const automatic = seat(start);
        if (automatic !== undefined) {
            if (offset[0] === 0 && offset[1] === 0) {
                return automatic;
            }
            const moved = nudge(start, { axis, offset, size });
            return moved === undefined ? undefined : seat(moved);
        }
    }
}

interface Nudge {
    readonly axis: number;
    readonly size: readonly number[];
    readonly offset: readonly [number, number];
}

function nudge(start: number, { axis, size, offset }: Nudge) {
    // Along a side, depth takes the place of the fixed horizontal or vertical axis.
    const across = axis === 0 ? 2 : 0;
    const down = axis === 1 ? 2 : 1;
    const point = coordinates(start);
    point[across] += offset[0];
    point[down] += offset[1];
    if (point.every((value, i) => Number.isInteger(value) && value >= 0 && value + size[i] <= limits[i])) {
        return start + offset[0] * strides[across] + offset[1] * strides[down];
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
