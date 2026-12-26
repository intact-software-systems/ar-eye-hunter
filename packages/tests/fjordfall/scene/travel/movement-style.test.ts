import { MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import type { WorldObject } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { boot, world } from './travel-fixture.ts';

const looks = ['Gentle', 'Bouncy', 'Heavy', 'Sneaky', 'Silly', 'Graceful'] as const;
function travel(rideFeel: WorldObject['rideFeel'], flying: boolean) {
    const item = { ...boot, ...(rideFeel ? { rideFeel } : {}) };
    const material = new MeshLambertMaterial();
    const mesh = new CreationMesh(item, material);
    const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
    const body = mesh.pieces[0].surface.mesh;
    const rest = body.position.clone();
    const wheels = mesh.travel!.root.getWorldQuaternion(new Quaternion());
    function at(tick: number, reduced = false) {
        const metres = Math.min(2, tick / 15);
        const moved = { ...pose, z: pose.z - metres, travel: { flying, metres } };
        mesh.play({ pose: moved, tick, reduced });
        expect(mesh.root.position).toEqual(new Vector3());
        expect(mesh.travel!.root.getWorldQuaternion(new Quaternion())).toEqual(wheels);
        return [...body.position.clone().sub(rest).toArray(), ...body.quaternion.toArray()];
    }
    const samples = Array.from({ length: 101 }, (_, tick) => at(tick));
    const quiet = at(101, true);
    mesh.dispose();
    material.dispose();
    return { samples, quiet };
}
it.each([true, false])('distinguishes all six styles on identical travel, settles and respects reduced motion (air %s)', (flying) => {
    const still = travel(undefined, flying).quiet;
    const traces = looks.map((feel) => {
        const { samples, quiet } = travel(feel, flying);
        expect(quiet).toEqual(still);
        expect(samples.at(-1)![1]).toBeCloseTo(0, 3);
        return JSON.stringify(samples.slice(0, 25));
    });
    expect(new Set(traces).size).toBe(6);
});

it('compresses a loaded chassis without shifting the crane or moving a wheel', () => {
    const paint = new MeshLambertMaterial();
    const mesh = new CreationMesh(boot, paint);
    const pose = new SoloPlay({ ...world, objects: [boot] }).advance(0, idleInput).poses[0];
    const hoist = { reach: 1, x: 0, z: 1, yaw: 0, height: 1, top: 1, mount: 1, anchorX: 0, anchorZ: 0 };
    mesh.play({ pose, tick: 0, reduced: false });
    const original = mesh.drawingBounds().max.y;
    const wheels = mesh.travel!.root.getWorldPosition(new Vector3());
    mesh.play({ pose: { ...pose, hoist }, tick: 10, reduced: false });
    expect(mesh.drawingBounds().max.y).toBeLessThan(original);
    expect(mesh.travel!.root.getWorldPosition(new Vector3())).toEqual(wheels);
    mesh.play({ pose, tick: 11, reduced: false });
    expect(mesh.drawingBounds().max.y).toBeCloseTo(original);
    mesh.dispose();
    paint.dispose();
});
