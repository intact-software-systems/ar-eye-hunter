import * as THREE from 'three';
import { expect, it } from 'vitest';

import { ClayBody } from '../../../../../apps/fjordfall/creature/clay.ts';
import { blendJoin } from '../../../../../apps/fjordfall/creature/play/blend-join.ts';
import { softLimb } from '../../../../../apps/fjordfall/creature/play/pulls.ts';

const shell = new ClayBody([
    { x: -1, y: -1 },
    { x: 1, y: -1 },
    { x: 1, y: 1 },
    { x: -1, y: 1 }
], 1);

it.each([1, -1])('softens the join on a sloping shell facing %i without reshaping the clay', (side) => {
    const ray = new THREE.Raycaster(new THREE.Vector3(.84, 0, side * 3), new THREE.Vector3(0, 0, -side));
    const hit = ray.intersectObject(new THREE.Mesh(shell.geometry))[0];
    const root = hit.point;
    const outward = hit.normal!.clone().normalize();
    const radius = .16;
    const limb = softLimb([root, root.clone().addScaledVector(outward, 1.4)], radius);
    const original = limb.clone();
    const bodyNormals = shell.geometry.getAttribute('normal').array.slice();

    blendJoin(limb, shell, { root, radius });

    expect(limb.getAttribute('position').array).toEqual(original.getAttribute('position').array);
    expect(limb.index?.array).toEqual(original.index?.array);
    expect(shell.geometry.getAttribute('normal').array).toEqual(bodyNormals);
    let seam = 0;
    let tip = 0;
    const positions = limb.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
        const along = new THREE.Vector3().fromBufferAttribute(positions, i).sub(root).dot(outward);
        const before = new THREE.Vector3().fromBufferAttribute(original.getAttribute('normal'), i);
        const after = new THREE.Vector3().fromBufferAttribute(limb.getAttribute('normal'), i);
        expect(after.length()).toBeCloseTo(1, 5);
        if (Math.abs(along) < .04) {
            expect(after.dot(outward)).toBeGreaterThan(before.dot(outward) + .5);
            seam++;
        }
        if (along > 1) {
            expect(after).toEqual(before);
            tip++;
        }
    }
    expect(seam).toBeGreaterThan(0);
    expect(tip).toBeGreaterThan(0);
});

it('leaves the rounded free end intact even on a stub shorter than its radius', () => {
    const root = new THREE.Vector3(0, 0, shell.surface(0, 0)!);
    const tip = root.clone().add(new THREE.Vector3(.1, 0, 0));
    const limb = softLimb([root, tip], .25);
    const before = limb.getAttribute('normal').clone();

    blendJoin(limb, shell, { root, radius: .25 });

    const positions = limb.getAttribute('position');
    let cap = 0;
    for (let i = 0; i < positions.count; i++) {
        if (positions.getX(i) > tip.x + .01) {
            expect(new THREE.Vector3().fromBufferAttribute(limb.getAttribute('normal'), i))
                .toEqual(new THREE.Vector3().fromBufferAttribute(before, i));
            cap++;
        }
    }
    expect(cap).toBeGreaterThan(0);
});
