import * as THREE from 'three';

import { computeClayShell, hasConnectedInterior } from './clay-shell.ts';
import { sculptVolume, type Stroke } from './volume/field.ts';

export interface Point {
    readonly x: number;
    readonly y: number;
}

export interface Point3 extends Point {
    readonly z: number;
}

const sides = 20;

export function outlineFrom(points: readonly Point[], tolerance: number): Point[] | undefined {
    if (points.length < 3 || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
        return;
    }
    const path = points.map((p) => new THREE.Vector2(p.x, p.y)).filter((p, i, all) => i === 0 || !p.equals(all[i - 1]));
    if (path[0].distanceTo(path[path.length - 1]) > tolerance) {
        return;
    }
    if (path[0].equals(path[path.length - 1])) {
        path.pop();
    }
    const area = Math.abs(THREE.ShapeUtils.area(path));
    if (path.length < 3 || area < 0.035 || crosses(path)) {
        return;
    }

    const curve = new THREE.CurvePath<THREE.Vector2>();
    for (const [i, a] of path.entries()) {
        curve.add(new THREE.LineCurve(a, path[(i + 1) % path.length]));
    }
    // A sliver narrower than a grid cell can disappear between samples.
    const perimeter = curve.getLength();
    if (area < perimeter ** 2 / 256) {
        return;
    }
    const count = THREE.MathUtils.clamp(Math.ceil(perimeter / 0.06), 32, 240);
    const samples = Array.from({ length: count }, (_, i) => curve.getPoint(i / count));
    const smooth = samples.map((p, i) =>
        p.clone().multiplyScalar(0.6)
            .addScaledVector(samples[(i + 1) % count], 0.2)
            .addScaledVector(samples[(i + count - 1) % count], 0.2)
    );
    if (crosses(smooth) || !hasConnectedInterior(smooth)) {
        return;
    }
    return smooth.map(({ x, y }) => ({ x, y }));
}

export function crosses(path: readonly Point[]): boolean {
    for (const [i, a] of path.entries()) {
        const b = path[(i + 1) % path.length];
        for (let j = i + 2; j < path.length; j++) {
            if (i === 0 && j === path.length - 1) {
                continue;
            }
            const c = path[j];
            const d = path[(j + 1) % path.length];
            if (
                Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
                Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)
            ) {
                continue;
            }
            if (side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0) {
                return true;
            }
        }
    }
    return false;
}

function side(a: Point, b: Point, p: Point) {
    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

export class ClayBody {
    readonly geometry: THREE.BufferGeometry;

    constructor(outline: readonly Point[], fullness: number, strokes?: readonly Stroke[]) {
        const shell = computeClayShell(outline, fullness);
        const seed = createGeometry(shell.positions, shell.faces);
        this.geometry = strokes?.length ? sculptVolume(seed, strokes) : seed;
    }

    surface(x: number, y: number, rear = false): number | undefined {
        const sign = rear ? -1 : 1;
        const ray = new THREE.Ray(new THREE.Vector3(x, y, sign * 2048), new THREE.Vector3(0, 0, -sign));
        return this.firstContact(ray)?.z;
    }

    firstContact(ray: THREE.Ray) {
        const positions = this.geometry.getAttribute('position');
        const index = this.geometry.index!;
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        const c = new THREE.Vector3();
        const hit = new THREE.Vector3();
        let distance = Infinity;
        // Overhangs and tunnels can put several layers beneath a feature.
        for (let i = 0; i < index.count; i += 3) {
            a.fromBufferAttribute(positions, index.getX(i));
            b.fromBufferAttribute(positions, index.getX(i + 1));
            c.fromBufferAttribute(positions, index.getX(i + 2));
            if (ray.intersectTriangle(a, b, c, true, hit)) {
                distance = Math.min(distance, hit.distanceToSquared(ray.origin));
            }
        }
        return Number.isFinite(distance) ? ray.at(Math.sqrt(distance), hit) : undefined;
    }
}

function createGeometry(positions: number[], faces: number[]) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    return geometry;
}

export function bend(points: readonly Point3[], delta: Point3): Point3[] {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        lengths.push(lengths[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
    }
    const total = lengths[lengths.length - 1];
    return points.map(({ x, y, z }, i) => {
        const t = total > 0 ? lengths[i] / total : i / Math.max(1, points.length - 1);
        const weight = t * t * (3 - 2 * t);
        return { x: x + delta.x * weight, y: y + delta.y * weight, z: z + delta.z * weight };
    });
}

export function tailGeometry(points: readonly Point3[], radius: number): THREE.BufferGeometry {
    const path = points.map((p) => new THREE.Vector3(p.x, p.y, p.z)).filter((p, i, all) =>
        i === 0 || !p.equals(all[i - 1])
    );
    if (path.length < 2) {
        const dot = new THREE.SphereGeometry(radius, 20, 12);
        if (path[0]) {
            dot.translate(path[0].x, path[0].y, path[0].z);
        }
        return dot;
    }
    const curve = new THREE.CatmullRomCurve3(path);
    const steps = THREE.MathUtils.clamp(Math.ceil(curve.getLength() / 0.035), 12, 100);
    const { tangents, normals, binormals } = curve.computeFrenetFrames(steps, false);
    const positions: number[] = [];
    const faces: number[] = [];
    const capSteps = 5;
    const tipRadius = radius * 0.32;
    positions.push(...path[0].clone().addScaledVector(tangents[0], -radius).toArray());
    for (let k = 1 - capSteps; k < steps + capSteps; k++) {
        const i = THREE.MathUtils.clamp(k, 0, steps);
        const angle = (k - i) * Math.PI / (2 * capSteps);
        const width = THREE.MathUtils.lerp(radius, tipRadius, i / steps);
        const center = curve.getPointAt(i / steps).addScaledVector(tangents[i], width * Math.sin(angle));
        const start = positions.length / 3;
        for (let j = 0; j < sides; j++) {
            const theta = 2 * Math.PI * j / sides;
            const point = center.clone().addScaledVector(normals[i], width * Math.cos(angle) * Math.cos(theta))
                .addScaledVector(binormals[i], width * Math.cos(angle) * Math.sin(theta));
            positions.push(point.x, point.y, point.z);
            const a = start + j;
            const b = start + (j + 1) % sides;
            if (start === 1) {
                faces.push(0, b, a);
            }
            else {
                faces.push(a - sides, b - sides, a, b - sides, b, a);
            }
        }
    }
    const tip = positions.length / 3;
    positions.push(...path[path.length - 1].clone().addScaledVector(tangents[steps], tipRadius).toArray());
    for (let j = 0; j < sides; j++) {
        faces.push(tip - sides + j, tip - sides + (j + 1) % sides, tip);
    }
    return createGeometry(positions, faces);
}
