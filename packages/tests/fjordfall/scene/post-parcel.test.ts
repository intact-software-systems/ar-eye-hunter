import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('post'), sketch: createTrout() };
const carrier = createObject(world, 'fish', { x: 0, z: 0 });
const pose = { id: carrier.id, x: 0, y: 0, z: 0, yaw: 0, rx: 0, rz: 0, animations: [], lit: false };

it.each([.25, 1])('shows the parcel above the courier, beside it on delivery and gone on return at scale %s', (scale) => {
    const material = new THREE.MeshLambertMaterial();
    const model = new CreationMesh({ ...carrier, scale, growth: 'Bloom' }, material);
    model.play({ pose, tick: 0, reduced: true });
    const bounds = () => new THREE.Box3().setFromObject(model.root, true);
    const original = bounds();
    model.play({ pose: { ...pose, parcel: 'Carrying' }, tick: 1, reduced: true });
    expect(bounds().max.y).toBeGreaterThan(original.max.y + .3);
    const parcel = model.root.children.find((child) => child instanceof THREE.InstancedMesh)!;
    expect(new THREE.Box3().setFromObject(parcel).min.y).toBeGreaterThanOrEqual(original.max.y);
    model.play({ pose: { ...pose, parcel: 'Delivered' }, tick: 80, reduced: true });
    const delivered = new THREE.Box3().setFromObject(parcel);
    expect(delivered.min.x).toBeGreaterThan(original.max.x);
    expect(delivered.min.y).toBeCloseTo(0);
    expect(delivered.max.x - delivered.min.x).toBeGreaterThan(.3);
    model.play({ pose, tick: 200, reduced: true });
    expect(bounds()).toEqual(original);
    model.play({ pose: { ...pose, parcel: 'Carrying' }, tick: 400, reduced: false });
    expect(parcel.parent).toBe(model.root);
    model.build();
    expect(parcel.parent).toBeNull();
    model.dispose();
    material.dispose();
});
