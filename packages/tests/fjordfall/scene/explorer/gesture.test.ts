import { expect, it } from 'vitest';

import { setAbility } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { sceneOptions } from '../../../../../apps/fjordfall/src/controls/session/rendering/start-rendering.ts';
import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { extrude } from '../../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import {
    idleInput,
    SoloPlay,
    type PlayFrame
} from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { eyeHeight, frustum } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import { PlayerAvatars } from '../../../../../apps/fjordfall/src/scene/player-avatars.ts';
import { editTerrain } from '../../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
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

function besideWall() {
    const world = createWorld('bay');
    const wall = {
        ...createObject(world, 'wall', { x: 0, z: 11 }),
        sketch: extrude(Array(38).fill('5'.repeat(24)), 6)
    };
    const play = new SoloPlay({ ...world, objects: [wall] });
    play.advance(1 / 60, idleInput);
    return { play, wall };
}

it('explains a blocked gesture without pushing the camera through the wall', () => {
    const { play } = besideWall();
    play.gesture('Wave');
    const frame = advanceHalfGesture(play);
    expect(play.gesturePose?.progress).toBe(.5);
    expect(frame.players).toEqual([]);
    expect(frame.camera.z).toBeLessThan(10.7);
    expect(frame.message).toMatch(/step away/i);
    expect(advanceHalfGesture(play).message).toBe('');
});

it('explains a blocked drawing change in both directions without running a gesture', () => {
    const { play, wall } = besideWall();
    for (const item of [wall, undefined]) {
        expect(play.become(item)).toBe(true);
        const frame = advanceHalfGesture(play);
        expect(frame.players).toEqual([]);
        expect(play.gesturePose).toBeUndefined();
        expect(frame.message).toMatch(/step away/i);
        const firstPerson = play.advance(1 / 60, { ...idleInput, camera: true });
        expect(firstPerson.message).toBe('');
        expect(advanceHalfGesture(play).message).toBe('');
    }
});

it.each(
    [
        ['Wave', false],
        ['Celebrate', false],
        ['Wave', true],
        ['Celebrate', true]
    ] as const
)('keeps one hand supporting a pickup through %s with swimming %s', (name, swimming) => {
    const terrain = editTerrain(createTerrain('Grasslands', 256, 1), { x: 0, y: 0, z: 4 }, { mode: 'Lake', radius: 4, material: 'Water' });
    const world = { ...createWorld('lake'), sketch: createTrout(), terrain };
    const fish = setAbility(createObject(world, 'fish', { x: 0, z: 7.6 }), 'Pick up', true);
    const play = new SoloPlay({ ...world, objects: [fish] });
    play.advance(1 / 60, { ...idleInput, interact: true });
    if (swimming) {
        for (let tick = 0; tick < 90; tick++) {
            play.advance(1 / 60, { ...idleInput, move: 1 });
        }
    }
    const avatars = new PlayerAvatars(() => {});
    function arms(frame: PlayFrame) {
        const options = sceneOptions({ play, sandbox: play, filming: play });
        expect(options.activity).toMatchObject({ carrying: true, swimming });
        avatars.show(frame.players, { ...options, seconds: frame.tick / 60, reduced: false });
        return avatars.getObjectsByProperty('name', 'Sleeve').map((arm) => arm.rotation.clone());
    }
    play.gesture(name);
    const holding = arms(play.advance(0, idleInput));
    const [support, raised] = arms(advanceHalfGesture(play));
    expect(support).toEqual(holding[0]);
    expect(raised.z).toBeGreaterThan(Math.PI / 2);
    expect(raised.x).toBeLessThan(support.x);
    expect(arms(advanceHalfGesture(play))).toEqual(holding);
});
