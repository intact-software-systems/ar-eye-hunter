import * as THREE from 'three';
import { assert, expect, it } from 'vitest';

import { Shore } from '../../../../apps/fjordfall/magic-pencil/shore.ts';

const inlet = [
    { x: -3, z: -2 },
    { x: 3, z: -2 },
    { x: 3, z: 2 },
    { x: 1, z: 2 },
    { x: 1, z: -1 },
    { x: -1, z: -1 },
    { x: -1, z: 2 },
    { x: -3, z: 2 },
    { x: -3, z: -1.8 }
];

it('closes a loose loop without filling an inlet or spawning a walker in it', () => {
    const shore = Shore.draw(inlet);
    assert.isDefined(shore);
    expect(shore.contains({ x: 0, z: 0 })).toBe(false);
    expect(shore.contains({ x: 2, z: 1 })).toBe(true);
    expect(shore.contains(shore.center)).toBe(true);
    expect(Shore.draw(shore.rim)?.rim).toEqual(shore.rim);
});

it('puts a level meadow above the sea and leaves the inlet open in either drawing direction', () => {
    for (const outline of [inlet, inlet.toReversed()]) {
        const shore = Shore.draw(outline);
        assert.isDefined(shore);
        const island = shore.model();
        island.updateMatrixWorld();
        const ray = new THREE.Raycaster(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, -1, 0));
        expect(ray.intersectObject(island)).toHaveLength(0);
        ray.ray.origin.set(shore.center.x, 2, shore.center.z);
        expect(ray.intersectObject(island)[0]?.point.y).toBeCloseTo(0.22);
        expect(new THREE.Box3().setFromObject(island).min.y).toBeLessThan(0);
    }
});

it('rejects crossed, invalid and tiny scribbles', () => {
    expect(Shore.draw([{ x: 0, z: 0 }, { x: 2, z: 2 }, { x: -2, z: 2 }, { x: 3, z: 0 }])).toBeUndefined();
    expect(Shore.draw([...inlet, { x: NaN, z: 2 }])).toBeUndefined();
    expect(Shore.draw([{ x: 0, z: 0 }, { x: 0.1, z: 0 }, { x: 0, z: 0.1 }])).toBeUndefined();
});

it('keeps overshoots within the bay and a central clearing near the origin', () => {
    const shore = Shore.draw([{ x: -10, z: -6 }, { x: 8, z: -6 }, { x: 8, z: 6 }, { x: -10, z: 6 }, { x: -10, z: -6 }]);
    assert.isDefined(shore);
    expect(Math.hypot(shore.center.x, shore.center.z)).toBeLessThan(1);
    expect(shore.contains({ x: 5.1, z: 0 })).toBe(false);
    expect(shore.contains({ x: 0, z: 2.8 })).toBe(false);
    expect(shore.contains({ x: 0, z: -4.6 })).toBe(false);
});

it('breaks up long edges with stone ledges and casts a translucent reflection just beyond them', () => {
    const shore = Shore.draw(inlet);
    assert.isDefined(shore);
    const island = shore.model();
    island.updateMatrixWorld();
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 2, -2.42), new THREE.Vector3(0, -1, 0));
    const reflection = ray.intersectObject(island)[0];
    expect(reflection?.point.y).toBeCloseTo(0, 1);
    assert.instanceOf(reflection.object, THREE.Mesh);
    expect(reflection.object.material.transparent).toBe(true);
    const heights = new Set<number>();
    for (let x = -2; x < 2; x += 0.1) {
        ray.ray.origin.set(x, 2, -2.075);
        const hit = ray.intersectObject(island)[0];
        if (hit && hit.point.y > 0.05) {
            heights.add(Math.round(hit.point.y * 100));
        }
    }
    expect(heights.size).toBeGreaterThan(3);
});
