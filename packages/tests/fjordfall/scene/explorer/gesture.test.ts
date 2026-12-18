import { expect, it } from 'vitest';

import { sceneOptions } from '../../../../../apps/fjordfall/src/controls/session/start-rendering.ts';
import { extrude } from '../../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { eyeHeight, frustum } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

function advanceHalfGesture(play: SoloPlay) {
    for (let tick = 1; tick < 45; tick++) {
        play.advance(1 / 60, idleInput);
    }
    return play.advance(1 / 60, idleInput);
}

it('watches a gesture in third person without moving or rebuilding the player', () => {
    const play = new SoloPlay(createWorld('harbour'));
    play.advance(1 / 60, idleInput);
    const start = play.walkingView();
    const pose = () => sceneOptions({ play, sandbox: play, filming: play }).gesture;
    expect(pose()).toBeUndefined();
    play.gesture('Wave');
    expect(play.walkingView()).toEqual({ ...start, thirdPerson: true });
    advanceHalfGesture(play);
    expect(pose()).toEqual({ name: 'Wave', progress: .5 });
    play.gesture('Celebrate');
    expect(pose()).toEqual({ name: 'Celebrate', progress: 0 });
    for (let tick = 0; tick < 91; tick++) {
        play.advance(1 / 60, idleInput);
    }
    expect(pose()).toBeUndefined();
    expect(play.walkingView()).toEqual({ ...start, thirdPerson: true });
});

it.each([-1.5, 1.5])('frames the explorer after a vertical look of %s and allows looking around again', (lookY) => {
    const play = new SoloPlay(createWorld('harbour'));
    play.advance(1 / 60, { ...idleInput, lookY, lookX: .7 });
    const start = play.walkingView()!;
    play.gesture('Wave');
    const { camera, players } = advanceHalfGesture(play);
    const explorer = players[0];
    const planes = frustum({ ...camera, aspect: idleInput.aspect });
    for (const height of [0, eyeHeight]) {
        const point = { x: explorer.x - camera.x, y: explorer.y + height - camera.y, z: explorer.z - camera.z };
        expect(planes.every((plane) => plane(point) > 0), 'camera pitch ' + camera.pitch).toBe(true);
    }
    const framed = play.walkingView()!;
    expect(framed).toMatchObject({ x: start.x, z: start.z, yaw: start.yaw });
    play.advance(1 / 60, { ...idleInput, lookY: .1 });
    expect(play.walkingView()!.pitch).toBeCloseTo(framed.pitch - .1);
});

it('explains a blocked gesture without pushing the camera through the wall', () => {
    const world = createWorld('bay');
    const wall = {
        ...createObject(world, 'wall', { x: 0, z: 11 }),
        sketch: extrude(Array(38).fill('5'.repeat(24)), 6)
    };
    const play = new SoloPlay({ ...world, objects: [wall] });
    play.advance(1 / 60, idleInput);
    play.gesture('Wave');
    const frame = advanceHalfGesture(play);
    expect(play.gesturePose?.progress).toBe(.5);
    expect(frame.players).toEqual([]);
    expect(frame.camera.z).toBeLessThan(10.7);
    expect(frame.message).toMatch(/step away/i);
    expect(advanceHalfGesture(play).message).toBe('');
});
