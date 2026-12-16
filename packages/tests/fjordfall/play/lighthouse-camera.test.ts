import * as THREE from 'three';
import { expect, it } from 'vitest';

import { starter, starterPatterns } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { nearClip, verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each(
    [
        { power: 'Boat', aspect: 390 / 844 },
        { power: 'Fly', aspect: 16 / 9 }
    ] as const
)('frames the whole tower above the $power and below the HUD from launch to delivery', ({ power, aspect }) => {
    const world = createWorld('crossing');
    const source = { ...createObject(world, 'original', { x: 0, z: 0 }), sketch: starter(starterPatterns.Boat) };
    const project = createAdventure({ world, source, power, adventure: 'The Lost Lighthouse' }).right!;
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    const input = { ...idleInput, aspect, move: 1 };
    const camera = new THREE.PerspectiveCamera(verticalFovDegrees, aspect, nearClip, 300);
    const gate = new CreationMesh(project.objects.find((item) => item.id === 'sea-gate')!, new THREE.MeshLambertMaterial());
    const free = play.advance(0, input, 'Fly');
    const rideAtLaunch = free.poses.find((pose) => pose.id === 'ride')!;
    expect(free.camera.z - rideAtLaunch.z).toBeLessThan(10);
    let frame = play.advance(0, input);
    const marker = frame.poses.find((pose) => pose.id === 'sea-gate')!;
    gate.root.position.set(marker.x, marker.y, marker.z);
    gate.root.updateMatrixWorld();
    for (let tick = 0; tick <= 600; tick++) {
        const ride = frame.poses.find((pose) => pose.id === 'ride')!;
        const pier = frame.poses.find((pose) => pose.id === 'lighthouse')!;
        const { x, y, z, pitch, yaw } = frame.camera;
        camera.position.set(x, y, z);
        camera.rotation.set(pitch, yaw, 0, 'YXZ');
        camera.updateMatrixWorld();
        const tip = new THREE.Vector3(pier.x, pier.y + 11.45, pier.z - 4).project(camera);
        const hull = new THREE.Vector3(ride.x, ride.y, ride.z).project(camera);
        const sightline = new THREE.Vector3(ride.x, ride.y + .5, ride.z).sub(camera.position);
        const ray = new THREE.Raycaster(camera.position, sightline.clone().normalize(), 0, sightline.length());
        expect(ray.intersectObject(gate.root).length).toBe(0);
        expect(tip.y).toBeLessThan(.68);
        expect(hull.y).toBeGreaterThan(-.34);
        expect(tip.y - hull.y).toBeGreaterThan(.65);
        if (frame.game?.result) {
            break;
        }
        frame = play.advance(1 / 60, input);
    }
    expect(frame.game?.result).toBe('solo won');
    gate.dispose();
    const seat = play.advance(1 / 60, { ...idleInput, camera: true });
    const ride = seat.poses.find((pose) => pose.id === 'ride')!;
    expect(seat.camera.z).toBeCloseTo(ride.z);
});
