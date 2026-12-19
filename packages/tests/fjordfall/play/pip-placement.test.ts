import { expect, it } from 'vitest';

import { ReturnToPlay } from '../../../../apps/fjordfall/src/controls/return-to-play.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { ResidentSite } from '../../../../apps/fjordfall/src/scene/residents/resident-site.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('home'), terrain: starterTerrain('Fjordfall') };
const grid = world.sketch.grid.map((_, index) => {
    const row = Math.floor(index / 64);
    return row < 26 && (index % 64 === 0 || (row === 25 && index % 64 < 17)) ? 2 : 0;
});
const pending = {
    ...createObject(world, 'drawing', { x: 0, z: 0 }),
    sketch: { ...world.sketch, grid },
    libraryVersion: 'mine',
    scale: 1
};

it('keeps Pip and a tall borrowed drawing together after accepting the suggested spot', () => {
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 0, z: 6.85, yaw: 0, pitch: 0, thirdPerson: false });
    const back = new ReturnToPlay();
    back.remember(world, undefined, play);
    back.borrowedVersion = pending.libraryVersion;
    const pip = { x: 1, z: 1 };
    const copy = { ...pending, ...back.buildSpot(world, { pending, resident: pip }) };
    const placed = { ...world, objects: [copy] };
    const resumed = new SoloPlay(placed);
    back.resume(placed, resumed);
    const frame = resumed.advance(0, idleInput);
    expect(new ResidentSite(placed).resolveSite(frame.poses)).toMatchObject(pip);
    expect(Math.hypot(copy.x - pip.x, copy.z - pip.z)).toBeLessThan(6);
    expect(copy.scale * 2.6).toBeLessThanOrEqual(1.3);
    expect(pending.scale).toBe(1);
    expect(resumed.walkingView()).toEqual(play.walkingView());
    expect(back.borrowedVersion).toBeUndefined();
});

it('keeps the outer edge of a wide drawing clear of the quick build buttons on a narrow phone', () => {
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 0, z: 5.5, yaw: 0, pitch: 0, thirdPerson: false });
    const back = new ReturnToPlay();
    back.remember(world, undefined, play);
    const pip = { x: 1, z: 1 };
    const copy = { ...pending, ...back.buildSpot(world, { pending, resident: pip }) };
    // The 320 × 568 approach has about 512 px of focal length and 52 px of controls on the left.
    const leftEdge = copy.x - .85 * copy.scale;
    expect(160 + leftEdge * 512 / (5.5 - copy.z)).toBeGreaterThan(52);
});

it('shows a small borrowed drawing beside Glim after resuming on a phone', () => {
    const snow = { ...world, terrain: starterTerrain('Snowlands') };
    const play = new SoloPlay(snow);
    play.restoreWalk({ x: 0, z: 6.85, yaw: 0, pitch: -.25, thirdPerson: false });
    const back = new ReturnToPlay();
    back.remember(snow, undefined, play);
    const resident = new ResidentSite(snow).resolveSite([])!;
    const dot = { ...pending, sketch: { ...world.sketch, grid: [1, ...world.sketch.grid.slice(1)] } };
    const copy = { ...dot, ...back.buildSpot(snow, { pending: dot, resident }) };
    const placed = { ...snow, objects: [copy] };
    const resumed = new SoloPlay(placed);
    back.resume(placed, resumed);
    const frame = resumed.advance(0, idleInput);
    expect(new ResidentSite(placed).resolveSite(frame.poses)).toEqual(resident);

    // Glim covers the middle 140 pixels on a 360 × 740 phone.
    const screenX = 180 + copy.x * 667 / (frame.camera.z - copy.z);
    expect(screenX).toBeGreaterThan(250);
    expect(screenX).toBeLessThan(360);
});
