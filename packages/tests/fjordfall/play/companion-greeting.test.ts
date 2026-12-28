import { expect, it } from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const base = createWorld('home');
const drawing = { ...createSketch(), grid: Array<number>(4096).fill(2) };
const source = { ...createObject(base, 'fish', { x: -4.5, z: 7.5 }), sketch: drawing, scale: .5 };
const home = { ...base, objects: [source] };

it('shows a wide painted face at a slight angle even from a side landing', () => {
    const play = new SoloPlay(home);
    play.startAtCreation(source.id, .31, { travelling: true, movement: 'Ground' });
    for (let i = 0; i < 90; i++) {
        play.advance(1 / 60, idleInput);
    }
    const { camera, poses: [friend] } = play.advance(0, idleInput);
    const toViewer = Math.atan2(camera.x - friend.x, camera.z - friend.z);
    expect(Math.cos(friend.yaw - toViewer)).toBeGreaterThan(.9);
    expect(Math.abs(Math.sin(friend.yaw - toViewer))).toBeGreaterThan(.1);
    expect(friend.x).toBeGreaterThan(source.x);
    play.setCompanion({ home: source, here: true, travelling: false });
    expect(play.advance(0, idleInput).poses[0]).toMatchObject({ x: -4.5, z: 7.5, yaw: 0 });
    expect(source.turns).toBe(0);
});

it('opens on the flying drawing above the horizon and keeps look controls free', () => {
    const play = new SoloPlay(home);
    play.startAtCreation(source.id, .31, { travelling: true, movement: 'Fly' });
    for (let i = 0; i < 90; i++) {
        play.advance(1 / 60, idleInput);
    }
    const { camera, poses: [friend] } = play.advance(0, idleInput);
    const range = Math.hypot(camera.x - friend.x, camera.z - friend.z);
    expect((friend.y - camera.y) / range).toBeGreaterThan(.3);
    expect(camera.pitch).toBeGreaterThan(.28);
    const moved = play.advance(1 / 60, { ...idleInput, lookY: .25 });
    expect(moved.camera.pitch).toBeLessThan(camera.pitch);
    expect(Math.abs(moved.poses[0].y - friend.y)).toBeLessThan(.3);
    play.advance(1 / 60, { ...idleInput, lookY: .5 });
    play.advance(1 / 60, { ...idleInput, lookY: -.8 });
    for (let i = 0; i < 90; i++) {
        play.advance(1 / 60, idleInput);
    }
    const returned = play.advance(0, idleInput);
    expect(returned.poses[0].y).toBeLessThan(returned.camera.y + 2);
});

it('keeps ordinary flight at eye level when looking up outside a greeting', () => {
    const play = new SoloPlay(home);
    play.setCompanion({ home: source, travelling: true, here: true, movement: 'Fly' });
    play.advance(1 / 60, { ...idleInput, lookY: -.4 });
    for (let i = 0; i < 90; i++) {
        play.advance(1 / 60, idleInput);
    }
    const { camera, poses: [friend] } = play.advance(0, idleInput);
    expect(friend.y).toBeLessThan(camera.y + 2);
});
