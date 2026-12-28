import * as THREE from 'three';
import { expect, it } from 'vitest';
import { defaultExplorer } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { pilotSeat } from '../../../../../apps/fjordfall/src/scene/explorer/pilot-seat.ts';
import { SeatedPilot } from '../../../../../apps/fjordfall/src/scene/explorer/seated-pilot.ts';
import { boot } from '../travel/travel-fixture.ts';

const paint = new THREE.MeshLambertMaterial();

it('follows the current roof through a banked turn before the scene has rendered', () => {
    const vehicle = new CreationMesh({ ...boot, forward: 1 }, paint);
    vehicle.build();
    const seat = pilotSeat(vehicle)!;
    const pilot = new SeatedPilot(defaultExplorer, vehicle);
    pilot.sit(0, false, false);
    expect(pilot.visible).toBe(true);
    expect(pilot.position.y).toBeCloseTo(vehicle.drawingBounds().max.y);
    const nose = new THREE.Vector3(0, 0, -1);
    expect(nose.clone().applyQuaternion(pilot.quaternion).x).toBeCloseTo(-1);
    vehicle.root.position.set(7, 4, 8);
    vehicle.root.rotation.set(.12, 1.1, -.19, 'YXZ');
    seat.parent.position.x += .3;
    seat.parent.scale.setScalar(.9);
    pilot.sit(1, false, true);
    const anchor = seat.parent.localToWorld(seat.position.clone());
    expect(pilot.position.distanceTo(anchor)).toBeCloseTo(0);
    const heading = new THREE.Vector3(-1, 0, 0).applyQuaternion(vehicle.root.quaternion);
    expect(nose.applyQuaternion(pilot.quaternion).distanceTo(heading)).toBeCloseTo(0);
    expect(pilot.scale.x).toBeCloseTo(.9 * vehicle.root.scale.x * seat.scale);
    vehicle.dispose();
});

it('hides the pilot when there is nothing to sit on', () => {
    const vehicle = new CreationMesh({ ...boot, sketch: { ...boot.sketch, grid: boot.sketch.grid.map(() => 0) } }, paint);
    const pilot = new SeatedPilot(defaultExplorer, vehicle);
    pilot.sit(0, true, false);
    expect(pilot.visible).toBe(false);
    vehicle.dispose();
});

it('rests on a broad chair seat instead of a raised backrest or floating speck', () => {
    const grid = boot.sketch.grid.map((_, i) => {
        const x = i % 64, y = Math.floor(i / 64);
        return Number((x >= 13 && x <= 20 && y >= 9 && y <= 54) || (x >= 13 && x <= 51 && y >= 30 && y <= 36) || (x === 32 && y === 5));
    });
    const item = { ...boot, sketch: { ...boot.sketch, grid } };
    const seat = (pilotFit?: { side: 'Left' | 'Right'; grip: 'Low'; }) => {
        const vehicle = new CreationMesh({ ...item, pilotFit }, paint);
        vehicle.build();
        const rider = new SeatedPilot(defaultExplorer, vehicle);
        rider.sit(0, false, false);
        const point = rider.position.clone();
        vehicle.dispose();
        return point;
    };
    const automatic = seat();
    expect(automatic.y).toBeCloseTo(2.5 * boot.scale!);
    expect(Math.abs(automatic.x)).toBeLessThan(.5);
    expect(seat({ side: 'Left', grip: 'Low' }).x).toBeLessThan(-1);
    expect(seat({ side: 'Right', grip: 'Low' }).x).toBeGreaterThan(1);
});

it.each(['Small', 'Tall'] as const)('keeps a %s rider seated through turns and settles after a bump', (body) => {
    const vehicle = new CreationMesh({ ...boot, pilotFit: { side: 'Centre', grip: 'High' } }, paint);
    vehicle.build();
    const rider = new SeatedPilot({ ...defaultExplorer, body }, vehicle);
    rider.sit(0, false, false);
    expect(rider.getObjectByName('Sleeve')!.rotation.x).toBeGreaterThan(1.5);
    vehicle.root.position.y += .15;
    rider.sit(.05, false, false);
    const upright = new THREE.Vector3(0, 1, 0);
    const lean = () => upright.clone().applyQuaternion(rider.quaternion).distanceTo(upright);
    expect(lean()).toBeGreaterThan(.01);
    for (let step = 2; step < 20; step++) {
        rider.sit(.05 * step, false, false);
    }
    expect(lean()).toBeLessThan(.001);
    vehicle.root.rotation.y = .14;
    rider.sit(1, false, true);
    expect(lean()).toBeGreaterThan(.01);
    rider.sit(1.05, true, true);
    expect(lean()).toBeCloseTo(0);
    vehicle.dispose();
});
