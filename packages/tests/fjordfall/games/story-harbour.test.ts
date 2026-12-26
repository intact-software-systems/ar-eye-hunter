import { expect, it } from 'vitest';

import { storyHarbour } from '../../../../apps/fjordfall/src/games/story/story-harbour.ts';
import { moveObjects } from '../../../../apps/fjordfall/src/play/move-objects.ts';
import { blocksTransition, computePlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { canAdvance } from '../../../../apps/fjordfall/src/play/physics/travel-clearance.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { createObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
it('keeps boats and walkers on opposite turns and locks a busy span', () => {
    const world = storyHarbour('harbour');
    expect(validateWorld(world)).toEqual([]);
    const bridge = new PlayObject(world.objects.find((item) => item.id === 'lift-span')!);
    const boat = new PlayObject(world.objects.find((item) => item.id === 'mail-boat')!);
    const walker = new PlayObject({ ...createObject(world, 'walker', { x: 0, z: 4 }), sketch: boat.item.sketch });
    const space = { ...computePlaySpace([bridge], []), terrain: world.terrain };
    const test = (body: PlayObject) => canAdvance({ ...body.box, x: 0, z: 1 }, body, space);
    expect(test(walker)).toBe(true);
    expect(test(boat)).toBe(false);
    walker.box = { ...walker.box, z: 1 };
    expect(blocksTransition(bridge, computePlaySpace([bridge, walker], []), true)).toBe(true);
    bridge.open = true;
    expect(test(walker)).toBe(false);
    expect(test(boat)).toBe(true);
    boat.box = { ...boat.box, x: 0 };
    expect(blocksTransition(bridge, computePlaySpace([bridge, boat], []))).toBe(true);
});

it('waits for both the light and open channel before bringing the parcel to the workshop', () => {
    const world = storyHarbour('port');
    const bodies = world.objects.map((item) => new PlayObject(item));
    const space = { ...computePlaySpace(bodies, []), terrain: world.terrain };
    const object = (id: string) => bodies.find((b) => b.item.id === id)!;
    const bridge = object('lift-span'), boat = object('mail-boat'), lamp = object('port-light'), parcel = object('mail-crate');
    const run = () => {
        for (let tick = 0; tick < 550; tick++) {
            moveObjects([], space, tick);
        }
    };
    run();
    expect(boat.box.x).toBe(-6);
    lamp.lit = true;
    run();
    expect(boat.box.x).toBeLessThan(-2);
    expect(parcel.carrier).toBe(boat);
    bridge.open = true;
    run();
    expect(parcel.carrier).toBeUndefined();
    expect(parcel.box.x).toBeGreaterThan(4);
    expect(bodies.filter((b) => b.item.id === 'mail-crate')).toHaveLength(1);
});
