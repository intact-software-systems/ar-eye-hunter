import {
    adjacentCell,
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Volume
} from '../../drawing/extrusion.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { mechanismClip } from '../mechanism-clip.ts';
import { turnContacts, unsupportedBlocks } from '../part-contacts.ts';
import { computeCentralPivot, type ObjectPart } from '../part-selection.ts';
import type { Assembly } from './invention.ts';
import { isSpinSupported } from './is-spin-supported.ts';

const outward = { Left: 0, Right: 1, Top: 2, Bottom: 3, Front: 5 };
const axes = ['x', 'y', 'z'] as const;

function coordinates(block: number) {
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

export function attachmentPivot(
    part: ObjectPart,
    volume: Volume,
    { base, side, pivot, kit }: Assembly
): ObjectPart | string {
    const face = outward[side];
    // Independently animated parts stop the slide but cannot carry a sibling.
    const moving = unsupportedBlocks(base.parts ?? []);
    const contacts = part.blocks.filter((block) => {
        const support = adjacentCell(block, face ^ 1);
        return volume.cells[support] && !moving.has(support);
    });
    if (!contacts.length) {
        return 'This does not fit on a moving part. Move the copy to a fixed block.';
    }
    if (kit === 'Door' || pivot === 'Hinge') {
        return hinge(part, contacts, { side, door: kit === 'Door' });
    }
    if (pivot === 'Centre') {
        const axis = axes[Math.floor(face / 2)];
        const center = computeCentralPivot(part.blocks);
        if (!isSpinSupported({ blocks: part.blocks, center, face, volume, moving })) {
            return 'This could come loose when it spins. Reset, nudge the copy or choose Hinge.';
        }
        return { ...part, pivot: center, axis };
    }
    return {
        ...part,
        pivot: nearestContact(contacts),
        ability: kit === 'Lamp' ? 'Light up' : 'Manual',
        axis: side === 'Top' || side === 'Bottom' ? 'x' : 'y'
    };
}

// Take the outermost supported line so the copy swings away from the base.
function hinge(part: ObjectPart, contacts: number[], { side, door }: { side: Assembly['side']; door: boolean; }) {
    const axis = side === 'Top' || side === 'Bottom' ? 'x' : 'y';
    const across = (block: number) => side === 'Front' ? block % GRID_SIZE : Math.floor(block / AREA);
    const span = part.blocks.map(across);
    const low = Math.min(...span), high = Math.max(...span);
    const supported = contacts.map(across);
    const first = Math.min(...supported), last = Math.max(...supported);
    const start = first - low <= high - last;
    const edge = start ? first : last;
    if (door && edge !== low && edge !== high) {
        return 'Move the door until its left or right edge rests against your drawing.';
    }
    const backwards = side === 'Bottom' || side === 'Right' ? !start : start;
    return {
        ...part,
        axis,
        pivot: nearestContact(contacts.filter((block) => across(block) === edge)),
        ability: 'Interact',
        clip: mechanismClip({ kind: 'Hinge', axis, degrees: 90, backwards })
    } satisfies ObjectPart;
}

export function turnPivot(item: WorldObject, part: ObjectPart) {
    const contacts = turnContacts(part, item.parts ?? [], computeVolume(item.sketch).cells);
    return contacts.length ? nearestContact(contacts, part.pivot) : undefined;
}

export function nearestContact(contacts: readonly number[], target = computeCentralPivot(contacts)) {
    const [x, y, z] = coordinates(target);
    function distance(block: number) {
        const [a, b, c] = coordinates(block);
        return (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2;
    }
    return contacts.reduce((a, b) => distance(a) <= distance(b) ? a : b);
}
