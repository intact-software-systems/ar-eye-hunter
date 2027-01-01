import {
    adjacentCell,
    AREA,
    GRID_SIZE,
    MAX_DEPTH,
    type Volume
} from '../../extrusion.ts';
import { computeSectionRadiusSquared, type GeometricForm } from '../../forms/geometric-forms.ts';
import { connectedLine } from '../connected-line.ts';
import { toPullCoordinates } from './compute-pull.ts';

interface SolidPull {
    readonly shape: GeometricForm['name'];
    readonly start: number;
    readonly end: number;
    readonly backRoom: number;
}

interface SolidDisplacement {
    readonly origin: readonly number[];
    readonly delta: readonly number[];
    readonly axis: number;
    readonly direction: number;
    readonly size: number;
}

interface SolidDrag {
    readonly start: number;
    readonly previous: number | undefined;
    readonly end: number;
    readonly pointerType: string | undefined;
}

interface SolidDragEnd {
    readonly end: number;
    readonly hint: string;
}

const strides = [1, GRID_SIZE, AREA];
const limits = [GRID_SIZE, GRID_SIZE, MAX_DEPTH];

const minimumSize = 3;

export function computeSolidDragEnd({ start, previous, end, pointerType }: SolidDrag): SolidDragEnd {
    if (pointerType === undefined) {
        return { end, hint: '' };
    }
    const current = computeSolidDisplacement(start, end);
    const prior = computeSolidDisplacement(start, previous ?? start);
    // A one-cell lead near a diagonal can come from rounding either coordinate.
    let axis = current.axis;
    const along = current.delta[prior.axis] * prior.direction;
    if (prior.size >= minimumSize && along >= minimumSize && current.size - along <= 1) {
        axis = prior.axis;
    }
    const distance = current.delta[axis];
    const size = Math.abs(distance);
    return {
        end: start + Math.sign(distance) * Math.min(size, MAX_DEPTH) * strides[axis],
        hint: size > MAX_DEPTH ? `Maximum size ${MAX_DEPTH}. Drag back to shrink.` : ''
    };
}

function computeSolidDisplacement(start: number, end: number): SolidDisplacement {
    const origin = toPullCoordinates(start);
    const delta = toPullCoordinates(end).map((value, i) => value - origin[i]);
    const size = Math.max(...delta.map(Math.abs));
    const axis = delta.findIndex((value) => Math.abs(value) === size);
    return { origin, delta, axis, direction: Math.sign(delta[axis]), size };
}

export function computeSolidPull({ shape, start, end, backRoom }: SolidPull, volume: Volume) {
    const { origin, size, axis, direction } = computeSolidDisplacement(start, end);
    if (size < minimumSize) {
        return 'Drag farther to pull a solid.';
    }
    if (size > MAX_DEPTH) {
        return 'Too large. Drag back to shrink.';
    }
    const stride = direction * strides[axis];
    const shift = backRoom * AREA;
    // A drag across the front starts at the first free face on that row of material.
    let face = start;
    while (volume.cells[adjacentCell(face, 2 * axis + Number(direction > 0)) - shift]) {
        face += stride;
    }
    const tip = toPullCoordinates(face)[axis] + direction * size;
    if (tip < 0 || tip >= limits[axis]) {
        return 'No room at this edge. Try a shorter drag.';
    }
    const across = (axis + 1) % 3;
    const up = (axis + 2) % 3;
    const first = face + stride + crossShift(origin[across], across, size) + crossShift(origin[up], up, size);
    const blocks = new Set<number>();
    let attached = false;
    for (const offset of solidOffsets(shape, size, stride)) {
        const block = first + offset;
        if (volume.cells[block - shift]) {
            return 'Paint in the way. Try a smaller shape.';
        }
        if (!attached && volume.cells[block - stride - shift]) {
            attached = Array.from(connectedLine(face - shift, block - stride - shift)).every((cell) =>
                volume.cells[cell]
            );
        }
        blocks.add(block);
    }
    return attached ? blocks : 'No room to attach here. Try a smaller shape.';
}

function crossShift(value: number, axis: number, size: number) {
    const low = Math.max(0, Math.min(limits[axis] - size, value - Math.floor(size / 2)));
    return (low - value) * strides[axis];
}

function* solidOffsets(shape: GeometricForm['name'], size: number, stride: number) {
    const axis = strides.indexOf(Math.abs(stride));
    const centre = (size - 1) / 2;
    // A radius of 1.5 fills all nine cells, making the smallest cylinder a cube.
    const diameter = shape === 'Cylinder' && size === 3 ? 2 : size;
    for (let x = 0; x < size; x++) {
        for (let y = 0; y < size; y++) {
            const radiusSquared = computeSectionRadiusSquared(diameter, x - centre, y - centre);
            const offset = x * strides[(axis + 1) % 3] + y * strides[(axis + 2) % 3];
            for (let z = 0; z < size; z++) {
                const distance = shape === 'Ball' ? (z - centre) ** 2 : 0;
                if (shape === 'Cube' || distance <= radiusSquared) {
                    yield offset + z * stride;
                }
            }
        }
    }
}
