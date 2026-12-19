import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { moveObjects } from '../../../../apps/fjordfall/src/play/move-objects.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const terrain = {
    ...createTerrain('Blank world', 256, 5),
    edits: Object.fromEntries(
        Array.from({ length: 19 }, (_, i) => i - 12).flatMap((x) =>
            Array.from({ length: 19 }, (_, i) => i - 9).flatMap((z) => [-2, -1].map((y) => [[x, y, z].join(','), 'Water' as const]))
        )
    )
};

function trout(id: string, z: number, turns = 0) {
    const item: WorldObject = {
        ...createObject(createWorld('lagoon'), id, { x: 0, z }),
        turns,
        sketch: createTrout(),
        solid: false,
        speed: 2,
        swim: { mode: 'Free swim', personality: 'Social', radius: 6, route: [] }
    };
    return new PlayObject(item);
}

function aim(fish: PlayObject, others: PlayObject[]) {
    const body = new PlayObject(fish.item);
    body.altitude = -body.bounds.height - .12;
    moveObjects([], { terrain, objects: [body, ...others], walkers: [], occupied: new Set() }, 1);
    return body.box;
}

it('draws a social swimmer toward distant schoolmates and away from crowded flanks', () => {
    const fish = trout('centre', 0);
    expect(aim(fish, [trout('distant', 8)]).z).toBeGreaterThan(0);
    expect(aim(fish, [trout('crowded', 1)]).z).toBeLessThan(0);
});

it('balances headings across the school independent of which fish is listed first', () => {
    const fish = trout('centre', 0);
    const left = trout('left', -5, 1);
    const right = trout('right', 5, 3);
    expect(aim(fish, [left, right]).z).toBeCloseTo(0);
    expect(aim(fish, [right, left]).z).toBeCloseTo(0);
});

it('leaves a lone swimmer undisturbed by distant or broken creations', () => {
    const fish = trout('centre', 0);
    const hidden = trout('broken', 3, 1);
    hidden.broken = true;
    expect(aim(fish, [hidden, trout('distant', 18, 1)])).toEqual(aim(fish, []));
});

it('coordinates parallel swimmers in open water across render rates and object order', () => {
    const fish = [trout('left', -6).item, trout('centre', 0).item, trout('right', 6).item];
    function race(hz: number, objects: WorldObject[]) {
        const play = new SoloPlay({ ...createWorld('lagoon'), terrain, objects });
        for (let frame = 0; frame < hz * 3; frame++) {
            play.advance(1 / hz, idleInput);
        }
        return play.advance(0, idleInput).poses;
    }
    const result = race(60, fish);
    const [centre, left, right] = result;
    expect(result.map((pose) => pose.id)).toEqual(['centre', 'left', 'right']);
    expect(left.z).toBeGreaterThan(-6);
    expect(right.z).toBeLessThan(6);
    expect(centre.x).toBeLessThan(-4);
    expect(result).toEqual(race(30, fish));
    expect(result).toEqual(race(60, fish.toReversed()));
    expect(centre.z).toBeCloseTo(0, 8);
    expect(left.z).toBeCloseTo(-right.z, 8);
});
