import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay, travelHeading } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('keeps a driver in view when a flying creation blocks the rear camera', () => {
    const world = createWorld('island');
    const picture = { ...createObject(world, 'driver', { x: 0, z: 6 }), sketch: createTrout() };
    const car = setAbility(picture, 'Drive', true);
    const bird = setAbility({ ...picture, id: 'bird', z: 7.5, height: 2 }, 'Fly', true);
    function view(objects: typeof car[]) {
        const play = new SoloPlay({ ...world, objects });
        play.startAtCreation(car.id);
        const frame = play.advance(1 / 60, { ...idleInput, aspect: 390 / 844 });
        const { camera } = frame;
        return { heading: travelHeading(camera), distance: Math.hypot(camera.x - car.x, camera.z - car.z) };
    }
    const open = view([car]);
    expect(open.distance).toBeGreaterThan(4);
    const blocked = view([car, bird]);
    expect(blocked.heading).toBe(open.heading);
    expect(blocked.distance).toBeCloseTo(open.distance);
});

it('frames one grouped drawing as a whole and lets Camera switch back to the starting view', () => {
    const world = createWorld('paper');
    const body = { ...createObject(world, 'body', { x: 0, z: 7.6 }), group: 'pair', sketch: createTrout() };
    const tip = { ...body, id: 'tip', height: 4, z: 6.5 };
    const input = { ...idleInput, aspect: 820 / 1180 };
    const play = new SoloPlay({ ...world, objects: [body, tip] });
    const { camera } = play.advance(0, input);
    const planes = frustum({ ...camera, aspect: input.aspect });
    // The trout is 16 cells tall. Include the top of the higher drawing and the base of the lower one.
    for (const { y, z } of [{ y: tip.height + 1.6, z: tip.z }, { y: 0, z: body.z }]) {
        const relative = { x: -camera.x, y: y - camera.y, z: z - camera.z };
        expect(planes.every((check) => check(relative) >= 0)).toBe(true);
    }
    expect(play.walkingView()).toMatchObject({ x: 0, z: 10 });
    expect(play.advance(.05, { ...input, camera: true }).camera.z).toBe(10);
});
