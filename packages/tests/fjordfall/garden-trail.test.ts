import { expect, it } from 'vitest';

import { gardenTrail } from '../../../apps/fjordfall/src/home/trails/garden-trail.ts';
import { idleInput, SoloPlay } from '../../../apps/fjordfall/src/play/solo-play.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';
it('rides the cloud lift and lands on the garden', () => {
    const world = gardenTrail('garden', undefined, true);
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 270 && frame.camera.z > -6; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    for (let i = 0; i < 180; i++) {
        frame = play.advance(1 / 60, idleInput);
    }
    expect(frame.camera.y).toBeGreaterThan(4);
    expect(frame.camera.z).toBeLessThan(-1);
});
it('takes off and descends to the garden on a flying drawing', () => {
    const world = gardenTrail('garden', undefined, false);
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 100 && !frame.occupied; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1, interact: !!frame.prompt });
    }
    expect(frame.occupied).toBe('invention');
    for (let i = 0; i < 90; i++) {
        frame = play.advance(1 / 60, { ...idleInput, lift: 1 });
    }
    for (let i = 0; i < 64; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    for (let i = 0; i < 240; i++) {
        frame = play.advance(1 / 60, { ...idleInput, lift: -1 });
    }
    const craft = frame.poses.find((p) => p.id === 'invention')!;
    expect(craft.z).toBeLessThan(-1);
    expect(craft.y).toBeCloseTo(4);
});
it('reaches the return pad and can take the same lift again', () => {
    const play = new SoloPlay(gardenTrail('garden', undefined, true));
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 160 && !frame.prompt.includes('Return lift'); i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.prompt).toContain('Return lift');
    for (let i = 0; i < 70; i++) {
        frame = play.advance(1 / 60, idleInput);
    }
    frame = play.advance(1 / 60, { ...idleInput, interact: true });
    for (let i = 0; i < 120; i++) {
        frame = play.advance(1 / 60, idleInput);
    }
    expect(frame.camera.z).toBeGreaterThan(3);
    expect(frame.camera.y).toBeLessThan(2);
    for (let i = 0; i < 120 && frame.camera.z > 0; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.y).toBeGreaterThan(4);
});
