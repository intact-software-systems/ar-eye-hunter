import { Vector3, type BufferGeometry } from 'three';

import { ClayBody, type Point3 } from '../creature/clay.ts';
import { ClayVolume } from './clay-volume.ts';

interface Sampling {
    readonly warmup: number;
    readonly samples: number;
}

interface Gesture {
    readonly kind: 'pull' | 'bend';
    readonly from: Point3;
    readonly to: Point3;
}

interface Shape {
    readonly height: number;
    // The full width hides the bend inside the wider belly. Measure max x above y = 1.2.
    readonly tipRight: number;
    readonly geometryBytes: number;
}

interface Milliseconds {
    readonly p50: number;
    readonly p95: number;
}

interface Measurement {
    readonly previewMs: Milliseconds;
    readonly settleMs: Milliseconds;
    readonly preview: Shape;
    readonly final: Shape;
}

interface Comparison {
    readonly pull: { v2: Measurement; v3: Measurement; hybrid: Measurement; };
    readonly bend: { v2: 'unsupported: solid strokes only add or cut'; v3: Measurement; hybrid: Measurement; };
}

interface Trial {
    readonly preview: () => BufferGeometry;
    readonly settle: () => BufferGeometry;
}

export function measureClay(clock: Pick<Performance, 'now'>, sampling: Sampling): Comparison {
    const outline = Array.from({ length: 64 }, (_, i) => ({
        x: Math.cos(i * Math.PI / 32),
        y: Math.sin(i * Math.PI / 32)
    }));
    const volume = ClayVolume.fromOutline(outline);
    if (!volume) {
        throw new Error('Round fixture rejected');
    }

    const root = { x: 0, y: .98, z: 0 };
    const tip = { x: 0, y: 1.3, z: 0 };
    const pull: Gesture = { kind: 'pull', from: root, to: tip };
    const bend: Gesture = { kind: 'bend', from: tip, to: { ...tip, x: .48 } };
    const stroke = { from: root, to: tip, radius: .2, cut: false };
    // Model release as a fresh reconstruction from committed state for all three trials.
    const rebuild = () => new ClayBody(outline, 1, [stroke]).geometry;
    const v2 = measureTrial(clock, sampling, { preview: rebuild, settle: rebuild });
    const upright = computeEdit(volume, pull);

    return {
        pull: {
            v2,
            v3: measureTrial(clock, sampling, createTrial(volume, pull, false)),
            hybrid: measureTrial(clock, sampling, createTrial(volume, pull, true))
        },
        bend: {
            v2: 'unsupported: solid strokes only add or cut',
            v3: measureTrial(clock, sampling, createTrial(upright, bend, false)),
            hybrid: measureTrial(clock, sampling, createTrial(upright, bend, true))
        }
    };
}

function createTrial(volume: ClayVolume, gesture: Gesture, hybrid: boolean): Trial {
    const settle = () => computeEdit(volume, gesture).surface();
    if (!hybrid) {
        return { preview: settle, settle };
    }
    const base = volume.surface();
    return { preview: () => computePreview(base, gesture), settle };
}

function measureTrial(clock: Pick<Performance, 'now'>, sampling: Sampling, trial: Trial): Measurement {
    const previewMs: number[] = [];
    const settleMs: number[] = [];
    for (let i = -sampling.warmup; i < sampling.samples; i++) {
        const start = clock.now();
        const preview = trial.preview();
        const release = clock.now();
        const final = trial.settle();
        const end = clock.now();
        try {
            if (i >= 0) {
                previewMs.push(release - start);
                settleMs.push(end - release);
            }
            if (i === sampling.samples - 1) {
                return {
                    previewMs: computePercentiles(previewMs),
                    settleMs: computePercentiles(settleMs),
                    preview: computeShape(preview),
                    final: computeShape(final)
                };
            }
        }
        finally {
            preview.dispose();
            final.dispose();
        }
    }
    throw new Error('Missing clay measurements');
}

function computeEdit(volume: ClayVolume, gesture: Gesture): ClayVolume {
    const next = new ClayVolume(volume);
    if (!next[gesture.kind](gesture.from, gesture.to)) {
        throw new Error('Rejected clay fixture ' + gesture.kind);
    }
    return next;
}

function computePreview(base: BufferGeometry, gesture: Gesture): BufferGeometry {
    const mesh = base.clone();
    const positions = mesh.getAttribute('position');
    const delta = new Vector3().subVectors(gesture.to, gesture.from);
    const point = new Vector3();
    for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i);
        const weight = 1 - point.distanceToSquared(gesture.from) / .25;
        if (weight > 0) {
            point.addScaledVector(delta, weight * weight);
            positions.setXYZ(i, point.x, point.y, point.z);
        }
    }
    mesh.computeVertexNormals();
    return mesh;
}

function computeShape(mesh: BufferGeometry): Shape {
    const positions = mesh.getAttribute('position');
    let tipRight = -Infinity;
    for (let i = 0; i < positions.count; i++) {
        if (positions.getY(i) > 1.2) {
            tipRight = Math.max(tipRight, positions.getX(i));
        }
    }
    if (!Number.isFinite(tipRight)) {
        throw new Error('Missing clay tip above y = 1.2');
    }
    mesh.computeBoundingBox();
    const geometryBytes = Object.values(mesh.attributes).reduce(
        (total, attribute) => total + attribute.array.byteLength,
        mesh.index?.array.byteLength ?? 0
    );
    return { height: mesh.boundingBox!.getSize(new Vector3()).y, tipRight, geometryBytes };
}

function computePercentiles(times: readonly number[]): Milliseconds {
    const sorted = times.toSorted((a, b) => a - b);
    return { p50: sorted[Math.ceil(.5 * sorted.length) - 1], p95: sorted[Math.ceil(.95 * sorted.length) - 1] };
}

if (import.meta.main) {
    const sampling = { warmup: 5, samples: 30 };
    console.log(JSON.stringify({ sampling, ...measureClay(performance, sampling) }, null, 2));
}
