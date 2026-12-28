import { MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { boot, world } from './travel-fixture.ts';

function ride(feel: 'Light' | 'Heavy') {
    const item = { ...boot, rideFeel: feel };
    const mesh = new CreationMesh(item, new MeshLambertMaterial());
    const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
    const suspension = mesh.travel!.root.getWorldQuaternion(new Quaternion());
    function at(tick: number, z: number, reduced = false) {
        mesh.play({ pose: { ...pose, z }, tick, reduced });
        expect(mesh.root.position.length()).toBe(0);
        expect(mesh.travel!.root.getWorldQuaternion(new Quaternion())).toEqual(suspension);
        return new Vector3(0, 1, 0).applyQuaternion(mesh.pieces[0].surface.mesh.getWorldQuaternion(new Quaternion())).z;
    }
    return { at, mesh };
}
it('leans back on acceleration and dips on braking without shifting gameplay or wheels', () => {
    const light = ride('Light'), heavy = ride('Heavy');
    for (const { at } of [light, heavy]) {
        expect(at(0, 8)).toBe(0);
    }
    const spring = light.at(2, 7.8);
    expect(spring).toBeGreaterThan(.01);
    expect(heavy.at(2, 7.8)).toBeGreaterThan(0);
    expect(heavy.at(2, 7.8)).toBeLessThan(spring);
    expect(light.at(2, 7.8)).toBeCloseTo(spring);
    for (const { at, mesh } of [light, heavy]) {
        for (let t = 3; t <= 40; t++) {
            at(t, 8 - t / 10);
        }
        expect(at(41, 4)).toBeLessThan(0);
        expect(at(42, 4, true)).toBe(0);
        expect(at(43, 4)).toBe(0);
        mesh.dispose();
    }
});
