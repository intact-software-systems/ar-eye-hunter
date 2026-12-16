import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { PlayObject, sweep } from '../../../../apps/fjordfall/src/play/play-space.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { overlaps } from '../../../../apps/fjordfall/src/world/footprint.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const truck = setAbility(createObject(world, 'truck', { x: 0, z: 8 }), 'Drive', true);
const crate = { ...createObject(world, 'crate', { x: 0, z: 5 }), cargo: 'Push' as const };

function drive(objects: PlayObject[], occupied = new Set<PlayObject>()) {
    const driver = new PlayObject(truck);
    return sweep({ driver, from: driver.box, to: { ...driver.box, z: -1 }, space: { inventions: true, objects, walkers: [], occupied } });
}

it('pushes a chain until the last load meets a wall without crushing either drawing', () => {
    const first = new PlayObject(crate);
    const second = new PlayObject({ ...crate, id: 'second', z: 3 });
    const wall = new PlayObject({ ...truck, id: 'wall', z: 1 });
    const result = drive([second, wall, first]);
    expect(second.box.z).toBeLessThan(3);
    expect(result.stopped).toBe(true);
    expect(overlaps(first.box, result.box)).toBe(false);
    expect(overlaps(second.box, first.box)).toBe(false);
    expect(overlaps(second.box, wall.box)).toBe(false);
    expect(crate.z).toBe(5);
});

it('leaves occupied and fixed drawings in place', () => {
    const load = new PlayObject(crate);
    expect(drive([load], new Set([load])).stopped).toBe(true);
    expect(load.box.z).toBe(5);
    const fixed = new PlayObject({ ...truck, id: 'fixed', z: 5 });
    expect(drive([fixed]).stopped).toBe(true);
    expect(fixed.box.z).toBe(5);
});

it('moves saved cargo along a platform route at the same rate across frame splits', () => {
    const platform = setAbility(setAbility(truck, 'Drive', false), 'Move', true);
    const scene = { ...world, objects: [{ ...platform, abilities: { ...platform.abilities!, route: [{ x: 0, z: 1 }] } }, crate] };
    expect(validateWorld(scene)).toEqual([]);
    function replay(hz: number) {
        const play = new SoloPlay(scene);
        for (let i = 0; i < hz; i++) {
            play.advance(1 / hz, idleInput);
        }
        return play.advance(0, idleInput).poses.find((pose) => pose.id === 'crate')!.z;
    }
    expect(replay(60)).toBeLessThan(2);
    expect(replay(30)).toEqual(replay(60));
    expect(replay(144)).toEqual(replay(60));
});
