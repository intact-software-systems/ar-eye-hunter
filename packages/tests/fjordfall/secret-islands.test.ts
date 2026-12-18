import { expect, it } from 'vitest';
import { secretIslands } from '../../../apps/fjordfall/src/home/secret-islands.ts';
import { idleInput, SoloPlay } from '../../../apps/fjordfall/src/play/solo-play.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';

it('enters a repaired whale on foot and can leave from the cabin', () => {
    const world = secretIslands('islands');
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(JSON.parse(JSON.stringify(world)));
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 160 && frame.camera.x > -5; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.x).toBeLessThan(-5);
    for (let i = 0; i < 190 && frame.camera.x < -5; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.x).toBeGreaterThan(-5);
});
it('sails the whale past its berth', () => {
    const play = new SoloPlay(secretIslands('islands'));
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 180; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1, interact: i === 12 });
    }
    expect(frame.camera.z).toBeLessThan(0);
});
it('fits the incoming engine under the roof beside both return signs', () => {
    const world = secretIslands('repair', secretIslands('test').objects[0].sketch);
    expect(validateWorld(world)).toEqual([]);
    const poses = new SoloPlay(world).advance(0, idleInput).poses;
    for (const pose of poses) {
        expect(pose.y).toBeLessThan(4);
    }
});
it('warns before a marked gravity walk, flips only after opt-in and resets on exit', () => {
    const play = new SoloPlay(secretIslands('garden'));
    play.restoreWalk({ x: 6.5, z: 6, yaw: 0, pitch: 0, thirdPerson: false });
    const waiting = play.advance(1 / 30, idleInput);
    expect(waiting.message).toMatch(/flip/i);
    play.advance(1 / 60, { ...idleInput, interact: true });
    let frame = waiting;
    for (let i = 0; i < 50; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.roll).toBe(Math.PI);
    expect(frame.camera.y).toBeGreaterThan(2);
    for (let i = 0; i < 190; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.z).toBeLessThan(-5);
    expect(frame.camera.roll).toBeUndefined();
});

it('keeps third person upright on the lit path', () => {
    const play = new SoloPlay(secretIslands('garden'));
    play.restoreWalk({ x: 6.5, z: 6, yaw: 0, pitch: 0, thirdPerson: true });
    play.advance(1 / 60, { ...idleInput, interact: true });
    for (let i = 0; i < 130; i++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        expect(frame.camera.roll).toBeUndefined();
    }
    expect(play.walkingView()?.z).toBeLessThan(0);
});
