import { expect, it } from 'vitest';

import { withGait } from '../../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computePlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { swim } from '../../../../apps/fjordfall/src/play/swimming/swim.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { overlaps } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';

const terrain = {
    ...createTerrain('Blank world', 256, 3),
    edits: Object.fromEntries(
        Array.from({ length: 16 }, (_, i) => i - 8).flatMap((x) =>
            Array.from({ length: 18 }, (_, j) => j - 9).flatMap((z) => [-1, -2, -3].map((y) => [[x, y, z].join(','), 'Water' as const]))
        )
    )
};
const pond = { ...createWorld('pond'), terrain };
const fish = withGait({
    ...createObject(pond, 'swimmer', { x: 0, z: 0 }),
    solid: false,
    speed: 3,
    sketch: createTrout(),
    travelDesign: { version: 1, wings: travelParts.wings },
    swim: { personality: 'Curious', mode: 'Follow path', radius: 6, route: [{ x: 1, z: 2, depth: .15 }] }
}, { kind: 'Walk' });
const become = { id: fish.id, mode: 'Become' as const };
const ashore = { ...become, ashore: true };

it('walks out of the pond, flies over land and recalls the same swimming route', () => {
    const play = new SoloPlay({ ...pond, objects: [fish] });
    const forward = { ...idleInput, move: 1 };
    for (let i = 0; i < 300; i++) {
        play.advance(1 / 60, forward, ashore);
    }
    const walking = play.advance(1 / 60, forward, ashore).poses[0];
    expect(Math.abs(walking.x)).toBeGreaterThan(9);
    expect(walking.y).toBeGreaterThanOrEqual(0);
    expect(walking.travel?.metres).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, { ...forward, lift: 1 }, ashore);
    }
    const flight = play.advance(1 / 60, forward, ashore).poses[0];
    expect(flight.travel?.flying).toBe(true);
    expect(flight.y).toBeGreaterThan(1);
    const poses = play.advance(1 / 60, idleInput, become).poses;
    expect(poses).toHaveLength(1);
    expect(poses[0].id).toBe(fish.id);
    expect(poses[0].y).toBeLessThan(0);
    expect(Math.abs(poses[0].x)).toBeLessThan(8);
    expect(fish.swim?.route).toEqual([{ x: 1, z: 2, depth: .15 }]);
});

it('rolls wheels backward in reverse', () => {
    const wheels = { ...fish, travelDesign: { version: 1 as const, wheels: travelParts.wheels } };
    const play = new SoloPlay({ ...pond, objects: [wheels] });
    const pose = play.advance(1 / 60, { ...idleInput, move: -1 }, ashore).poses[0];
    expect(pose.travel?.metres).toBeLessThan(0);
});

it('finds clear water when a moving obstacle occupies the return point', () => {
    const swimmer = new PlayObject(fish);
    const obstacle = new PlayObject({ ...fish, id: 'second' });
    swimmer.waterReturn = swimmer.box;
    swimmer.box = { ...swimmer.box, x: 15 };
    const space = computePlaySpace([swimmer, obstacle], []);
    swim(swimmer, { tick: 1, step: 1 / 60, players: [], space: { ...space, terrain } });
    expect(swimmer.altitude).toBeLessThan(0);
    expect(swimmer.waterReturn).toBeUndefined();
    expect(overlaps(swimmer.box, obstacle.box)).toBe(false);
});
