import * as THREE from 'three';

import type { Point3 } from '../clay.ts';

export function pullAt(points: readonly Point3[], contact: Point3, delta: Point3): Point3[] {
    const path = points.map((p) => new THREE.Vector3().copy(p));
    const lengths = [0];
    const finger = new THREE.Vector3().copy(contact);
    const projection = new THREE.Vector3();
    let closest = Infinity;
    let grab = 0;
    for (let i = 1; i < path.length; i++) {
        const line = new THREE.Line3(path[i - 1], path[i]);
        lengths.push(lengths[i - 1] + line.distance());
        line.closestPointToPoint(finger, true, projection);
        const distance = projection.distanceToSquared(finger);
        if (distance < closest) {
            closest = distance;
            grab = lengths[i - 1] + line.start.distanceTo(projection);
        }
    }

    const total = lengths[lengths.length - 1];
    if (!total) {
        return points.slice();
    }
    grab = THREE.MathUtils.clamp(grab, total * .1, total);
    const next = lengths.findIndex((length) => length >= grab);
    const before = grab - lengths[next - 1];
    const after = lengths[next] - grab;
    // A full sketchbook stroke has no room for an extra sample.
    if (path.length < 1024 && Math.min(before, after) > total * .025) {
        const point = path[next - 1].clone().lerp(path[next], before / (before + after));
        path.splice(next, 0, point);
        lengths.splice(next, 0, grab);
    }
    return path.map(({ x, y, z }, i) => {
        const distance = lengths[i];
        const weight = distance <= grab
            ? THREE.MathUtils.smoothstep(distance, 0, grab)
            : 1 - .75 * THREE.MathUtils.smoothstep(distance - grab, 0, total * .75);
        return { x: x + delta.x * weight, y: y + delta.y * weight, z: z + delta.z * weight };
    });
}

export function softLimb(points: readonly Point3[], radius: number): THREE.BufferGeometry {
    const path = points.map((p) => new THREE.Vector3().copy(p)).filter((point, i, all) =>
        i === 0 || !point.equals(all[i - 1])
    );
    if (path.length < 2) {
        const center = path[0] ?? new THREE.Vector3();
        return new THREE.SphereGeometry(radius, 20, 12).translate(center.x, center.y, center.z);
    }
    const smooth = path.map((point, i) => {
        if (i === 0 || i === path.length - 1) {
            return point;
        }
        const towardNeighbours = path[i - 1].clone().lerp(path[i + 1], .5).sub(point);
        return point.clone().addScaledVector(towardNeighbours.clampLength(0, radius), .5);
    });
    const curve = new THREE.CatmullRomCurve3(smooth);
    const steps = THREE.MathUtils.clamp(Math.ceil(curve.getLength() / .055), 16, 64);
    const frames = curve.computeFrenetFrames(steps, false);
    const positions: number[] = [];
    const sides = 20;
    const cap = 6;
    for (let ring = -cap; ring <= steps + cap; ring++) {
        const i = THREE.MathUtils.clamp(ring, 0, steps);
        const t = i / steps;
        const angle = (ring - i) * Math.PI / (2 * cap);
        const width = radius * computeGirth(t);
        const center = curve.getPointAt(t).addScaledVector(frames.tangents[i], width * Math.sin(angle));
        if (ring === -cap || ring === steps + cap) {
            positions.push(center.x, center.y, center.z);
            continue;
        }
        for (let j = 0; j < sides; j++) {
            const theta = j * 2 * Math.PI / sides;
            const vertex = center.clone().addScaledVector(frames.normals[i], width * Math.cos(angle) * Math.cos(theta))
                .addScaledVector(frames.binormals[i], width * Math.cos(angle) * Math.sin(theta));
            positions.push(vertex.x, vertex.y, vertex.z);
        }
    }
    return createLimbSurface(positions, sides);
}

function computeGirth(t: number) {
    const flare = .48 * (1 - THREE.MathUtils.smoothstep(t, 0, .46));
    const swelling = .24 * THREE.MathUtils.smoothstep(t, .46, .86);
    return .78 + flare + swelling;
}

function createLimbSurface(positions: number[], sides: number) {
    const faces: number[] = [];
    const pole = positions.length / 3 - 1;
    for (let j = 0; j < sides; j++) {
        const next = (j + 1) % sides;
        faces.push(0, next + 1, j + 1);
        for (let start = 1; start < pole - sides; start += sides) {
            const a = start + j;
            const b = start + next;
            faces.push(a, b, a + sides, b, b + sides, a + sides);
        }
        faces.push(pole - sides + j, pole - sides + next, pole);
    }
    const surface = new THREE.BufferGeometry();
    surface.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    surface.setIndex(faces);
    surface.computeVertexNormals();
    return surface;
}
