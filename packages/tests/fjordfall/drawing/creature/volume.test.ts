import * as THREE from 'three';
import { expect, it } from 'vitest';

import { ClayBody } from '../../../../../apps/fjordfall/creature/clay.ts';
import { sculptVolume } from '../../../../../apps/fjordfall/creature/volume/field.ts';

const seed = new ClayBody([
    { x: -1, y: -1 },
    { x: 1, y: -1 },
    { x: 1, y: 0.5 },
    { x: 0.4, y: 0.5 },
    { x: 0.4, y: 1 },
    { x: -1, y: 1 }
], 1);

it('extends a single skin behind the body without filling the notch or changing the front', () => {
    const geometry = sculptVolume(seed.geometry, [
        { from: { x: 0, y: 0, z: -0.5 }, to: { x: 0, y: 0, z: -1.3 }, radius: 0.2, cut: false }
    ]);
    const front = new THREE.Vector3(0.01, 0.013, 4);
    const back = new THREE.Vector3(0.01, 0.013, -4);
    const inward = new THREE.Vector3(0, 0, -1);
    const mesh = new THREE.Mesh(geometry);
    const hits = new THREE.Raycaster(front, inward).intersectObject(mesh);
    expect(hits).toHaveLength(1);
    expect(hits[0].point.z).toBeCloseTo(seed.surface(front.x, front.y)!, 1);
    expect(new THREE.Raycaster(back, new THREE.Vector3(0, 0, 1)).intersectObject(mesh)[0].point.z).toBeCloseTo(-1.5, 1);
    expect(new THREE.Raycaster(new THREE.Vector3(0.8, 0.8, 4), inward).intersectObject(mesh)).toHaveLength(0);
    expectClosed(geometry);
});

it('cuts through both sides and leaves a continuous wall facing into the tunnel', () => {
    const geometry = sculptVolume(seed.geometry, [
        { from: { x: 0, y: 0, z: -1 }, to: { x: 0, y: 0, z: 1 }, radius: 0.24, cut: true }
    ]);
    const mesh = new THREE.Mesh(geometry);
    const through = new THREE.Raycaster(new THREE.Vector3(0, 0, 4), new THREE.Vector3(0, 0, -1));
    expect(through.intersectObject(mesh)).toHaveLength(0);
    const across = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(1, 0, 0));
    const wall = across.intersectObject(mesh)[0];
    expect(wall.distance).toBeCloseTo(0.24, 1);
    expect(wall.face!.normal.x).toBeLessThan(-0.9);
    expectClosed(geometry);
});

it.each([0.13, 0.02])('keeps a diagonal groove ending at z=%s free of open seams and pinches', (z) => {
    const geometry = sculptVolume(seed.geometry, [{
        from: { x: -0.2, y: -0.4, z: 0.7 },
        to: { x: 0.9, y: 0.32, z },
        cut: true,
        radius: 0.18
    }]);
    expectClosed(geometry);
});

it('keeps the curved rim smooth between the front and back', () => {
    const circle = Array.from({ length: 60 }, (_, i) => ({ x: Math.cos(i * Math.PI / 30) * 1.4, y: Math.sin(i * Math.PI / 30) * 1.4 }));
    const geometry = sculptVolume(new ClayBody(circle, 1).geometry, []);
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const radial = new THREE.Vector3();
    const normal = new THREE.Vector3();
    let worst = 1;
    for (let i = 0; i < positions.count; i++) {
        if (Math.abs(positions.getZ(i)) < 0.03) {
            radial.set(positions.getX(i), positions.getY(i), 0).normalize();
            worst = Math.min(worst, radial.dot(normal.fromBufferAttribute(normals, i)));
        }
    }
    expect(worst).toBeGreaterThan(0.98);
});

function expectClosed(geometry: THREE.BufferGeometry) {
    const index = geometry.index!;
    const normals = geometry.getAttribute('normal');
    const vertices = geometry.getAttribute('position').count;
    const rings = Array.from({ length: vertices }, () => new Map<number, number>());
    expect(index.count).toBeGreaterThan(0);
    for (let i = 0; i < index.count; i++) {
        const from = index.getX(i);
        const to = index.getX(i % 3 === 2 ? i - 2 : i + 1);
        const third = index.getX(i % 3 === 0 ? i + 2 : i - 1);
        if (rings[from].has(to)) {
            throw Error('Duplicate directed edge');
        }
        rings[from].set(to, third);
    }
    const normal = new THREE.Vector3();
    for (let i = 0; i < vertices; i++) {
        const ring = rings[i];
        const first = ring.keys().next().value!;
        let next = first;
        let count = 0;
        do {
            if (!rings[next]?.has(i) || !ring.has(next) || count >= ring.size) {
                throw Error('Open seam or reversed winding');
            }
            next = ring.get(next)!;
            count++;
        }
        while (next !== first);
        if (count !== ring.size) {
            throw Error('Pinched surface at vertex ' + i);
        }
        if (!(Math.abs(normal.fromBufferAttribute(normals, i).length() - 1) < 0.001)) {
            throw Error('Invalid surface normal');
        }
    }
}
