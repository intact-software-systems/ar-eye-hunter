import { MeshLambertMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/lagoon-sites.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const terrain = createTerrain('Archipelago', 256, 715);
const { water } = lagoonSites(terrain, { radius: 2.3, height: 2 })[0];
const bay = { ...createWorld('bay'), terrain };
const boot: WorldObject = {
    ...createObject(bay, 'boot', water),
    sketch: { ...bay.sketch, depth: 1, overrides: { 0: 1, 64: 1, 65: 1, 66: 1 } },
    speed: 2,
    swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] },
    swimDesign: { version: 1, heading: 'Right' }
};
const control = { id: 'boot', mode: 'Become' } as const;

it('steers the confirmed side first without mirroring a boot or changing its placement', () => {
    for (const turns of [0, 1, 2, 3]) {
        const item = { ...boot, turns };
        const play = new SoloPlay({ ...bay, objects: [item] });
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 }, control);
        const pose = frame.poses[0];
        const forward = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), turns * Math.PI / 2);
        const sight = new Vector3(pose.x - frame.camera.x, 0, pose.z - frame.camera.z).normalize();
        // Keep the route ahead and at least half of the drawing's horizontal silhouette in view.
        expect(sight.dot(forward)).toBeGreaterThan(.7);
        expect(sight.cross(forward).length()).toBeGreaterThan(.5);
        expect(new Vector3(pose.x - water.x, 0, pose.z - water.z).dot(forward)).toBeCloseTo(2 / 60);
        const material = new MeshLambertMaterial();
        const creation = new CreationMesh(item, material);
        creation.root.rotation.y = pose.yaw;
        creation.play({ pose, tick: frame.tick, reduced: false });
        const surface = creation.pieces[0].surface.mesh;
        expect(surface.localToWorld(new Vector3(1, 0, 0)).dot(forward)).toBeCloseTo(1);
        creation.dispose();
        material.dispose();
    }
});

it('takes identical routes and stops at the same obstacle with or without available art', () => {
    const wall = { ...boot, id: 'wall', swim: undefined, swimDesign: undefined, x: water.x + 1 };
    const positions = [];
    for (const asset of [undefined, 'striped-fin', 'unknown']) {
        const fin = asset ? { asset, revision: '1', face: 0, flip: false, tint: 0xff0000 } : undefined;
        const swimmer = { ...boot, swimDesign: { ...boot.swimDesign!, fin } };
        const play = new SoloPlay({ ...bay, objects: [wall, swimmer] });
        const trace = Array.from({ length: 60 }, () => play.advance(1 / 60, { ...idleInput, move: 1 }, control).poses[0]);
        expect(trace[59].x - water.x).toBeCloseTo(.7, 1);
        positions.push({ trace, bounds: new PlayObject(swimmer).bounds });
    }
    expect(positions[1]).toEqual(positions[0]);
    expect(positions[2]).toEqual(positions[0]);
});

it('freezes propulsion during scheduled, idle, meal and lazy rests and resumes for steering and food', () => {
    const schedule = { activeSeconds: 1, restSeconds: 2 };
    const play = new SoloPlay({ ...bay, objects: [{ ...boot, swim: { ...boot.swim!, schedule } }] });
    const ticks = (play: SoloPlay, count: number) => Array.from({ length: count }, () => play.advance(1 / 60, idleInput).poses[0].swimTicks).at(-1);
    expect(ticks(play, 65)).toBe(60);
    expect(play.advance(1 / 60, idleInput, control).poses[0].swimTicks).toBe(60);
    expect(play.advance(1 / 60, { ...idleInput, strafe: 1 }, control).poses[0].swimTicks).toBe(61);
    expect(play.feed('boot')).toBe(true);
    expect(ticks(play, 74)).toBe(135);
    expect(ticks(play, 75)).toBe(135);
    expect(ticks(play, 1)).toBe(136);
    const lazy = new SoloPlay({ ...bay, objects: [{ ...boot, swim: { ...boot.swim!, personality: 'Lazy' } }] });
    expect(ticks(lazy, 370)).toBe(359);
    expect(ticks(lazy, 110)).toBe(360);
    const plain = new SoloPlay({ ...bay, objects: [{ ...boot, swimDesign: undefined }] });
    expect(plain.advanceRoom(1 / 60, new Map([['player', idleInput]])).get('player')!.poses[0]).not.toHaveProperty('swimTicks');
});

it('keeps propulsion through a breach that crosses the scheduled resting boundary', () => {
    const playful = { ...boot, swim: { ...boot.swim!, personality: 'Playful' as const, schedule: { activeSeconds: 3, restSeconds: 3 } } };
    const play = new SoloPlay({ ...bay, objects: [playful] });
    for (let i = 0; i < 180; i++) {
        play.advance(1 / 60, idleInput);
    }
    expect(play.jumping('boot')).toBe(true);
    expect(play.advance(1 / 60, idleInput).poses[0].swimTicks).toBe(181);
});

it('keeps solo propulsion out of the room frame projection', () => {
    const play = new SoloPlay({ ...bay, objects: [boot] });
    const frame = play.advanceRoom(1 / 60, new Map([['solo', idleInput]])).get('solo')!;
    expect(frame.poses[0]).not.toHaveProperty('swimTicks');
});
