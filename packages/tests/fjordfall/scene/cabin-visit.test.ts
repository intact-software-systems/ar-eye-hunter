import * as THREE from 'three';
import {
    expect,
    it
} from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { followingCompanion } from '../../../../apps/fjordfall/src/play/companions/travelling-companion.ts';
import { CabinVisit } from '../../../../apps/fjordfall/src/scene/companions/homes/cabin-visit.ts';
import {
    cabinFurniture,
    cabinScale,
    createCompanionHouse
} from '../../../../apps/fjordfall/src/scene/companions/homes/companion-house.ts';
import { creationFit } from '../../../../apps/fjordfall/src/scene/creations/creation-fit.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const design = { left: 'Bed', right: 'Chair', roof: 'Flat', paint: 'Berry' } as const;

function setup() {
    const house = createCompanionHouse(design);
    house.position.set(3, 1, 4);
    house.rotation.y = Math.PI / 2;
    house.scale.setScalar(cabinScale);
    const paint = new THREE.MeshLambertMaterial();
    const owner = new CreationMesh(createObject(world, 'fox', { x: 3, z: 4 }), paint);
    owner.build();
    owner.root.position.set(3, 1, 4);
    const guest = new CreationMesh(createObject(world, 'fish', { x: 2, z: 4 }), paint);
    guest.build();
    guest.root.position.set(2, 1, 4);
    return { house, owner, guest };
}

it('fits a lone block and a flying guest including mounted wings to the preview supports', () => {
    const house = createCompanionHouse(design);
    house.scale.setScalar(cabinScale);
    const paint = new THREE.MeshLambertMaterial();
    const item = createObject(world, 'fish', { x: 0, z: 0 });
    const owner = new CreationMesh({ ...item, id: 'block', sketch: extrude(['5'], 1) }, paint);
    const guest = new CreationMesh(followingCompanion(item, 'Fly'), paint);
    owner.build();
    guest.build();
    const visit = new CabinVisit(house, design, false);
    visit.present(owner, guest, 1);
    const guestFit = creationFit(guest.root);
    const guestBounds = new THREE.Box3().setFromObject(guest.root, true);
    owner.root.position.set(0, 0, 0);
    visit.present(owner, guest, 1);
    expect(creationFit(guest.root)).toBe(guestFit);
    expect(new THREE.Box3().setFromObject(guest.root, true)).toEqual(guestBounds);
    const seats = cabinFurniture(design);
    for (const [sitter, seat] of [[owner, seats.owner!], [guest, seats.guest!]] as const) {
        const bounds = new THREE.Box3().setFromObject(sitter.root, true);
        const size = bounds.getSize(new THREE.Vector3());
        expect.soft(Math.max(size.x, size.y, size.z)).toBeCloseTo(seat.span * cabinScale);
        expect.soft(bounds.min.y).toBeCloseTo(seat.y * cabinScale);
        expect.soft(bounds.getCenter(new THREE.Vector3()).x).toBeCloseTo(seat.x * cabinScale);
    }
    owner.dispose();
    guest.dispose();
    paint.dispose();
});

it('rests on the bed and welcomes a visitor to the spare chair in a rotated cabin', () => {
    const { house, owner, guest } = setup();
    const visit = new CabinVisit(house, design, false);
    visit.present(owner, guest, 1);
    expect(owner.root.position.z).toBeGreaterThan(4.6);
    expect(guest.root.position.z).toBeLessThan(3.4);
    expect(owner.root.position.y).toBeGreaterThan(1);
    expect(guest.root.scale.x).toBeLessThan(1);
    expect(owner.item.z).toBe(4);
    const gate = house.getObjectByName('Cabin gate')!;
    expect(Math.abs(gate.rotation.y)).toBeCloseTo(Math.PI / 2);
});

it('moving the chair moves the sitter and walking away opens the gate', () => {
    const { house, owner } = setup();
    const visit = new CabinVisit(house, { ...design, left: 'Empty' }, false);
    visit.present(owner, undefined, 0);
    expect(owner.root.position.z).toBeLessThan(3.4);
    const gate = house.getObjectByName('Cabin gate')!;
    expect(gate.rotation.y).toBeCloseTo(0);
    owner.root.position.set(7, 1, 7);
    visit.present(owner, undefined, 0);
    expect(owner.root.position.x).toBe(7);
    expect(Math.abs(gate.rotation.y)).toBeCloseTo(Math.PI / 2);
});

it('reveals the lit floor when friends meet, then restores the painted roof', () => {
    const { house, owner, guest } = setup();
    const visit = new CabinVisit(house, design, false);
    const roof = house.getObjectByName('Cabin roof');
    visit.present(owner, guest, 1);
    expect(roof?.visible).toBe(false);
    expect(house.getObjectByName('Window light')?.visible).toBe(true);
    visit.present(owner, undefined, 0);
    expect(roof?.visible).toBe(true);
});
