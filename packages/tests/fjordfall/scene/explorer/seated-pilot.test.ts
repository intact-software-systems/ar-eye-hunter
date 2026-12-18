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
