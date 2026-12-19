import * as THREE from 'three';
import { expect, it } from 'vitest';

import { defaults, setAbility } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createWorkshop } from '../../../../../apps/fjordfall/src/library/village/create-workshop.ts';
import { createVillageDrawing, extrude } from '../../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { ResidentEncounter } from '../../../../../apps/fjordfall/src/scene/residents/resident-encounter.ts';
import { starterTerrain } from '../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('guest'), terrain: starterTerrain('Fjordfall') };
const seat = { ...createVillageDrawing(world, 'Seat'), x: 4, z: -3, turns: 1, scale: 1.5, height: .25 };
const built = { ...world, objects: [seat] };
const frame = new SoloPlay(built).advance(0, idleInput);
const view = { walker: { x: 3, z: -2 }, reduced: false, level: 0 };
const objects = new Map<string, CreationMesh>();
const invitation = { id: seat.id, width: 3, depth: 1.2, start: 0, deck: 1.75 };

it('rests on the scaled seat slats facing out and resumes the greeting at home when dismissed', () => {
    const pip = new ResidentEncounter(built);
    pip.advance(frame, view, objects);
    const home = pip.root.position.clone();
    pip.advance({ ...frame, tick: 80, guest: { ...invitation, kind: 'sit' } }, view, objects);
    expect(pip.root.position.y).toBeCloseTo(1);
    expect(pip.root.position.x).toBeGreaterThan(4);
    expect(pip.root.position.z).toBeCloseTo(-3);
    expect(pip.root.getWorldDirection(new THREE.Vector3()).x).toBeCloseTo(1);
    pip.advance(frame, view, objects);
    expect(pip.root.position).toEqual(home);
    expect(pip.root.scale.x).toBe(1);
    expect(pip.root.rotation.y).toBe(0);
    pip.dispose();
});

it('crosses a raised gate along its local normal with reduced motion keeping the crossing but omitting hops', () => {
    const pip = new ResidentEncounter(built);
    const poses = [{ ...frame.poses[0], y: 7.4 }];
    const guest = { ...invitation, kind: 'pass' as const, deck: 0 };
    for (const tick of [0, 50, 120]) {
        pip.advance({ ...frame, poses, tick, guest }, { ...view, reduced: true }, objects);
        expect(Math.sign(pip.root.position.x - 4)).toBe(Math.sign(50 - tick));
        expect(pip.root.position.z).toBeCloseTo(-3);
        expect(pip.root.position.y).toBeCloseTo(0);
    }
    expect(pip.root.getWorldDirection(new THREE.Vector3()).x).toBeCloseTo(1);
    pip.dispose();
});

it.each(['Fjordfall', 'Grasslands', 'Archipelago', 'Highlands', 'Sky Islands', 'Snowlands'] as const)(
    'shares a turning deck in %s without overlapping the player or bringing demonstration scenery',
    (landscape) => {
        const platform = {
            ...seat,
            abilities: { ...defaults, enabled: ['Move'] as const, rideable: true },
            sketch: extrude(['B'.repeat(20)], 8)
        };
        const resident = new ResidentEncounter({ ...built, objects: [platform], terrain: starterTerrain(landscape) });
        const guest = { ...invitation, kind: 'ride' as const, deck: 3 };
        for (const yaw of [0, Math.PI / 2]) {
            const poses = [{ ...frame.poses[0], x: 8, z: 4, yaw, y: 2 }];
            resident.advance({ ...frame, poses, occupied: seat.id, guest }, view, objects);
            expect(resident.root.visible).toBe(true);
            expect(resident.root.position.y).toBeCloseTo(3);
            resident.root.updateMatrixWorld();
            const bounds = new THREE.Box3();
            resident.root.traverseVisible((mesh) => {
                if (mesh instanceof THREE.Mesh) {
                    bounds.expandByObject(mesh, true);
                }
            });
            expect(bounds.min.y).toBeCloseTo(3, 1);
            expect(yaw ? 4 - bounds.max.z : bounds.min.x - 8).toBeGreaterThan(.28);
        }
        resident.dispose();
    }
);

it('keeps the seated guest visible past the lamp from spawn and the path', () => {
    let next = 0;
    const workshop = createWorkshop(world, () => String(++next));
    if (typeof workshop === 'string') {
        throw new Error(workshop);
    }
    const lamp = workshop.objects.find((item) => item.villagePart === 'Lamp')!;
    const bench = workshop.objects.find((item) => item.villagePart === 'Seat')!;
    const play = new SoloPlay(workshop);
    play.invitation.invite(bench.id);
    const sitting = play.advance(0, idleInput);
    const pip = new ResidentEncounter(workshop);
    pip.advance(sitting, view, objects);
    const material = new THREE.MeshLambertMaterial();
    const light = new CreationMesh(lamp, material);
    light.build();
    light.root.position.set(lamp.x, 0, lamp.z);
    light.root.updateMatrixWorld();
    for (const z of [sitting.camera.z, bench.z + 4]) {
        const from = new THREE.Vector3(sitting.camera.x, sitting.camera.y, z);
        for (const eye of [-.14, .14]) {
            const face = pip.root.position.clone().add(new THREE.Vector3(eye, .42, .32));
            const ray = new THREE.Raycaster(from, face.sub(from).normalize());
            expect(ray.intersectObject(light.root).length).toBe(0);
        }
    }
    light.dispose();
    material.dispose();
    pip.dispose();
});

it('puts Bramble on the driven trout in chase view and clears the first-person lens', () => {
    const valley = { ...world, terrain: starterTerrain('Grasslands'), sketch: createTrout() };
    const trout = setAbility(createObject(valley, 'trout', { x: 0, z: 7.6 }), 'Drive', true);
    const village = { ...valley, objects: [trout] };
    const play = new SoloPlay(village);
    const bramble = new ResidentEncounter(village);
    play.invitation.invite(trout.id);
    bramble.advance(play.advance(0, idleInput), view, objects);
    expect(bramble.root.visible).toBe(false);
    play.advance(.04, { ...idleInput, interact: true });
    for (let step = 0; step < 30; step++) {
        const chase = play.advance(.04, { ...idleInput, move: 1 });
        bramble.advance(chase, view, objects);
        expect(bramble.root.visible).toBe(true);
        expect(bramble.root.position.z).toBeCloseTo(chase.poses[0].z);
        expect(bramble.root.position.y).toBeGreaterThan(1);
        const facing = bramble.root.getWorldDirection(new THREE.Vector3());
        const toCamera = new THREE.Vector3().copy(chase.camera).sub(bramble.root.position).normalize();
        expect(facing.dot(toCamera)).toBeGreaterThan(.5);
    }
    bramble.advance(play.advance(.04, { ...idleInput, camera: true }), view, objects);
    expect(bramble.root.visible).toBe(false);
    bramble.dispose();
});
