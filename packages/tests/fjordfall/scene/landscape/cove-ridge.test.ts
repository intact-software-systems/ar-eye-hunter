import * as THREE from 'three';
import { expect, it } from 'vitest';

import { disposeTree } from '../../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { createLandscape } from '../../../../../apps/fjordfall/src/scene/landscape/create-landscape.ts';
import { LandscapeEffects } from '../../../../../apps/fjordfall/src/scene/landscape/landscape-effects.ts';

function visibleRidges(scene: THREE.Scene) {
    const ridges: THREE.Mesh[] = [];
    scene.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) {
            const bounds = new THREE.Box3().setFromObject(node);
            if (bounds.max.y > 40 && bounds.max.y < 75 && bounds.min.y < 0 && bounds.max.x > 70) {
                ridges.push(node);
            }
        }
    });
    return ridges;
}

function checkSlopes(mesh: THREE.Mesh, budget: number) {
    const positions = mesh.geometry.getAttribute('position');
    const indices = mesh.geometry.index;
    const triangles = (indices?.count ?? positions.count) / 3;
    const point = (index: number) => new THREE.Vector3().fromBufferAttribute(positions, indices?.getX(index) ?? index);
    const center = new THREE.Vector3(0, 0, -10);
    for (let i = 0; i < triangles * 3; i += 3) {
        const face = new THREE.Triangle(point(i), point(i + 1), point(i + 2));
        const normal = face.getNormal(new THREE.Vector3());
        const towardCove = center.clone().sub(face.a).setY(0);
        expect(normal.dot(towardCove)).toBeGreaterThan(0);
        expect(normal.y).toBeGreaterThan(0);
    }
    expect(triangles * (mesh instanceof THREE.InstancedMesh ? mesh.count : 1)).toBeLessThan(budget);
    const colors = mesh.geometry.getAttribute('color');
    expect(Array.from(colors.array).some((value) => value > .85)).toBe(true);
    expect(Array.from(colors.array).some((value) => value < .35)).toBe(true);
    // Sample both sides of the closing edge, avoiding rays exactly along shared triangle edges.
    for (let degree = 0; degree <= 360; degree++) {
        const angle = (degree === 360 ? -.01 : degree + .01) * Math.PI / 180;
        const direction = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
        const ray = new THREE.Raycaster(new THREE.Vector3(0, 15, -10), direction, 63, 105);
        expect(ray.intersectObject(mesh).length, String(degree)).toBeGreaterThan(0);
    }
}

it('surrounds the cove with continuous inward sloping rock and snow, adding an outer range at high detail', () => {
    const scene = new THREE.Scene();
    createLandscape(scene);
    const effects = new LandscapeEffects(scene);
    const [ridge] = visibleRidges(scene);
    expect(ridge).toBeDefined();
    checkSlopes(ridge, 979 * 12);
    effects.configure(2, true, false);
    const outer = visibleRidges(scene).find((mesh) => mesh !== ridge);
    if (!outer) {
        throw new Error('Missing high detail range');
    }
    checkSlopes(outer, 448 * 12);
    effects.configure(3, false, false);
    expect(visibleRidges(scene)).toEqual([ridge]);
    effects.dispose();
    disposeTree(scene);
});

it('keeps the seeded ledge, pine and falls in place', () => {
    const scene = new THREE.Scene();
    createLandscape(scene);
    const centers: THREE.Vector3[] = [];
    const matrix = new THREE.Matrix4();
    for (const mesh of scene.children) {
        if (!(mesh instanceof THREE.InstancedMesh)) {
            continue;
        }
        for (let i = 0; i < mesh.count; i++) {
            mesh.getMatrixAt(i, matrix);
            centers.push(new THREE.Vector3().setFromMatrixPosition(matrix));
        }
    }
    for (
        const landmark of [
            new THREE.Vector3(52.9794, 11.9347, -6.8),
            new THREE.Vector3(-23.3339, 5.7501, -49),
            new THREE.Vector3(20.5, 2.8992, -35.45)
        ]
    ) {
        expect(centers.some((center) => center.distanceTo(landmark) < .001)).toBe(true);
    }
    disposeTree(scene);
});
