import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld, type GroundPoint } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each([10, 6])('plays beside the player, returns home to z=%i and visits again', (z) => {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const home = createObject(world, 'trout', { x: -4, z });
    const play = new SoloPlay({ ...world, objects: [home] });
    play.setCompanion({ home, travelling: false, here: true });
    play.advance(1 / 60, idleInput);
    const place = play.walkingView()!;
    play.setRoutines(new Map([[home.id, place]]));
    const walk = Array.from({ length: 1200 }, () => play.advance(1 / 60, idleInput).poses[0]);
    const beside = walk.findIndex((p) => Math.hypot(p.x - place.x, p.z - place.z) < 1.5);
    expect(beside).toBeGreaterThan(0);
    const slope = (place.z - home.z) / (place.x - home.x);
    const sideways = (p: GroundPoint) => p.z - place.z - slope * (p.x - place.x);
    const playing = walk.findIndex((p) => Math.abs(sideways(p)) > .25);
    expect(playing).toBeGreaterThan(beside);
    const returned = walk.findIndex((p, tick) => tick > playing && p.x === home.x && p.z === home.z);
    expect(returned).toBeGreaterThan(playing);
    for (const visit of [walk.slice(beside, returned), walk.slice(returned)]) {
        expect(visit.some((p) => sideways(p) > .25)).toBe(true);
        expect(visit.some((p) => sideways(p) < -.25)).toBe(true);
    }
    expect(play.walkingView()).toEqual(place);
});
