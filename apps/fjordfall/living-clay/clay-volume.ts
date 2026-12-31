import { Vector3 } from 'three';

import type { Point, Point3 } from '../creature/clay.ts';
import { toSurfaceNets } from '../creature/volume/to-surface-nets.ts';
import { computeOutlineProfile } from './compute-outline-profile.ts';

// Fixed laboratory scale. Positive samples are inside. Two outer layers stay empty.
const size = 65;
const step = 4 / (size - 1);
const plane = size * size;
const field = { origin: { x: -2, y: -2, z: -2 }, width: size, height: size, depth: size, step };
const safeLimit = 2 - 2 * step;

function inside(point: Point3, margin: number) {
    return Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <= safeLimit - margin;
}

export class ClayVolume {
    private values: Float32Array<ArrayBuffer>;
    private readonly history: Float32Array<ArrayBuffer>[] = [];

    static fromOutline(points: readonly Point[]): ClayVolume | undefined {
        const profile = computeOutlineProfile(points, field);
        if (!profile) {
            return;
        }
        const { distances, radius } = profile;
        const clay = new ClayVolume();
        // Each column follows a circular arc from the rim to the broadest part of the drawing.
        for (let z = 0; z < size; z++) {
            const depth = (z * step - 2) / .85;
            for (let i = 0; i < plane; i++) {
                clay.values[z * plane + i] = radius - Math.sqrt((radius - distances[i]) ** 2 + depth ** 2);
            }
        }
        return clay;
    }

    constructor(source?: ClayVolume) {
        if (source) {
            // Edits replace the entire field, so previews can share immutable prior samples.
            this.values = source.values;
            this.history.push(...source.history);
            return;
        }
        this.values = new Float32Array(plane * size);
        for (let i = 0; i < this.values.length; i++) {
            const x = i % size * step - 2;
            const y = Math.floor(i / size) % size * step - 2;
            const z = Math.floor(i / plane) * step - 2;
            this.values[i] = 1 - Math.sqrt(x * x + y * y + z * z);
        }
    }

    snapshot() {
        return this.values.slice();
    }

    surface() {
        return toSurfaceNets(field, this.snapshot());
    }

    undo() {
        const previous = this.history.pop();
        if (!previous) {
            return false;
        }
        this.values = previous;
        return true;
    }

    sample(point: Point3) {
        const x = (point.x + 2) / step;
        const y = (point.y + 2) / step;
        const z = (point.z + 2) / step;
        if (!(x >= 0 && y >= 0 && z >= 0 && x < size - 1 && y < size - 1 && z < size - 1)) {
            return -step;
        }
        const i = Math.floor(x) + Math.floor(y) * size + Math.floor(z) * plane;
        const dx = x - Math.floor(x);
        const dy = y - Math.floor(y);
        const dz = z - Math.floor(z);
        return this.layer(i, dx, dy) * (1 - dz) + this.layer(i + plane, dx, dy) * dz;
    }

    private layer(i: number, x: number, y: number) {
        const v = this.values;
        return (v[i] * (1 - x) + v[i + 1] * x) * (1 - y) + (v[i + size] * (1 - x) + v[i + size + 1] * x) * y;
    }

    contact(point: Point3): Point3 | undefined {
        if (!inside(point, 0)) {
            return;
        }
        if (this.sample(point) > 0) {
            return { ...point };
        }
        let nearest: Point3 | undefined;
        let limit = .13 ** 2;
        const grid = new Vector3().copy(point).addScalar(2).divideScalar(step).round();
        for (let z = grid.z - 2; z <= grid.z + 2; z++) {
            for (let y = grid.y - 2; y <= grid.y + 2; y++) {
                for (let x = grid.x - 2; x <= grid.x + 2; x++) {
                    const candidate = new Vector3(x * step - 2, y * step - 2, z * step - 2);
                    const squared = candidate.distanceToSquared(point);
                    if (squared <= limit && this.values[x + size * y + plane * z] > 0) {
                        nearest = candidate;
                        limit = squared;
                    }
                }
            }
        }
        return nearest;
    }

    pull(from: Point3, to: Point3) {
        const axis = new Vector3().subVectors(to, from);
        if (!inside(from, .29) || !inside(to, .17) || axis.length() < step || this.sample(from) < 0) {
            return false;
        }
        const offset = new Vector3();
        return this.edit(from, to, (point, value) => {
            offset.subVectors(point, from);
            const t = Math.min(1, Math.max(0, offset.dot(axis) / axis.lengthSq()));
            const radius = .28 - .12 * t;
            const brush = radius - offset.addScaledVector(axis, -t).length();
            const blend = Math.max(0, .12 - Math.abs(value - brush));
            return Math.max(value, brush) + blend * blend / .48;
        });
    }

    bend(from: Point3, to: Point3) {
        return this.displace(from, to, .5);
    }

    press(from: Point3, to: Point3) {
        return this.displace(from, to, .35);
    }

    private displace(from: Point3, to: Point3, radius: number) {
        const motion = new Vector3().subVectors(to, from);
        if (
            !inside(from, .1) || !inside(to, .1) || motion.length() < step || motion.length() > .6 ||
            this.sample(from) < 0
        ) {
            return false;
        }
        const count = Math.ceil(motion.length() / step);
        const delta = motion.divideScalar(count);
        const centre = new Vector3();
        // Trace each destination backwards through a moving soft grab. Read the original
        // lattice only once per sample so the bend does not blur on every substep.
        return this.edit(from, to, (point, value) => {
            centre.copy(to);
            let moved = false;
            for (let i = 0; i < count; i++) {
                const weight = 1 - point.distanceToSquared(centre) / (radius * radius);
                if (weight > 0) {
                    point.addScaledVector(delta, -weight * weight);
                    moved = true;
                }
                centre.sub(delta);
            }
            return moved ? this.sample(point) : value;
        });
    }

    private edit(from: Point3, to: Point3, brush: (point: Vector3, value: number) => number) {
        // The grab radius is .5 and the pull including its blend is narrower.
        const lower = (a: number, b: number) => Math.max(0, Math.floor((Math.min(a, b) - .5 + 2) / step));
        const upper = (a: number, b: number) => Math.min(size - 1, Math.ceil((Math.max(a, b) + .5 + 2) / step));
        const left = lower(from.x, to.x);
        const right = upper(from.x, to.x);
        const bottom = lower(from.y, to.y);
        const top = upper(from.y, to.y);
        const back = lower(from.z, to.z);
        const front = upper(from.z, to.z);
        const next = this.snapshot();
        const point = new Vector3();
        let changed = false;
        for (let z = back; z <= front; z++) {
            for (let y = bottom; y <= top; y++) {
                for (let x = left; x <= right; x++) {
                    const i = x + y * size + z * plane;
                    point.set(x * step - 2, y * step - 2, z * step - 2);
                    next[i] = brush(point, this.values[i]);
                    if (next[i] >= 0 && (Math.min(x, y, z) < 2 || Math.max(x, y, z) >= size - 2)) {
                        return false;
                    }
                    changed ||= next[i] !== this.values[i];
                }
            }
        }
        if (!changed) {
            return false;
        }
        if (this.history.length === 16) {
            this.history.shift();
        }
        this.history.push(this.values);
        this.values = next;
        return true;
    }
}
