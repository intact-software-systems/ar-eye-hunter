import { expect, it } from 'vitest';

import { createShellFactory } from '../../../../../apps/fjordfall/src/library/village/create-shell-factory.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import { createWorld, type FjordWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

function example() {
    const world = createShellFactory(createWorld('island'));
    if (typeof world === 'string') {
        throw Error(world);
    }
    return world;
}

function run(world: FjordWorld) {
    const play = new SoloPlay(world);
    function advance(count: number) {
        let frame = play.advance(1 / 60, idleInput);
        for (let i = 1; i < count; i++) {
            frame = play.advance(1 / 60, idleInput);
        }
        return frame.poses.filter((pose) => pose.id.startsWith('shell-'));
    }
    advance(90);
    expect(play.factory?.control.action).toBe('Link factory');
    play.factory!.use('Link factory');
    return { play, advance };
}

it('sorts on width and stops until the delivery cart returns each original shell', () => {
    const world = example();
    expect(validateWorld(world)).toEqual([]);
    const { play, advance } = run({ ...world, objects: [...world.objects].reverse() });
    const sorter = world.objects.find((item) => item.id === 'shell-sorter')!;
    for (let batch = 0; batch < 8; batch++) {
        const size = batch % 2 ? 'Large' : 'Small';
        const waiting = advance(500);
        expect(play.factory?.control).toMatchObject({ status: size + ' · Cart full', action: 'Send cart' });
        const cart = waiting.find((pose) => pose.id === 'shell-cart')!;
        expect(Math.sign(cart.z - sorter.z)).toBe(size === 'Small' ? -1 : 1);
        const cargo = waiting.filter((pose) => pose.id.startsWith('shell-load'));
        expect(cargo).toHaveLength(2);
        expect(cargo.find((pose) => pose.id === 'shell-load-' + size)).toMatchObject({ x: cart.x, z: cart.z });
        expect(advance(100)).toEqual(waiting);
        play.factory!.use('Send cart');
    }
    expect(world).toEqual(example());
});

it('holds the loaded cart before a walker and resumes the same delivery when the track clears', () => {
    const world = example();
    const { play, advance } = run(world);
    const cart = advance(180).find((pose) => pose.id === 'shell-cart')!;
    const spawn = play.walkingView()!;
    const obstruction = { ...spawn, x: cart.x, z: cart.z + 2 };
    play.restoreWalk(obstruction);
    expect(play.walkingView()).toMatchObject(obstruction);
    play.factory!.use('Send cart');
    const stopped = advance(120);
    expect(play.factory!.control.status).toContain('Jam');
    const platform = stopped.find((pose) => pose.id === 'shell-cart')!;
    const shell = stopped.find((pose) => pose.id === 'shell-load-Small')!;
    expect(platform.z).toBeLessThan(obstruction.z - .8);
    expect(shell.z).toBeCloseTo(platform.z);
    expect(advance(120)).toEqual(stopped);
    play.restoreWalk(spawn);
    advance(360);
    expect(play.factory!.control.status).toBe('Large · Cart full');
    play.factory!.use('Send cart');
    advance(360);
    expect(play.factory!.control.status).toBe('Small · Cart full');
});

it.each([390 / 844, 844 / 390])('frames both shells and the cart at aspect %f, yielding to a look or walk', (aspect) => {
    const { play, advance } = run(example());
    advance(180);
    const input = { ...idleInput, aspect };
    function checkView() {
        const { camera, poses } = play.advance(1 / 60, input);
        const planes = frustum({ ...camera, aspect });
        for (const { id, x, y, z } of poses) {
            if (id.startsWith('shell-load') || id === 'shell-cart') {
                for (const edge of [-.55, .55]) {
                    const point = { x: x + edge - camera.x, y: y - camera.y, z: z - camera.z };
                    expect(planes.every((plane) => plane(point) > 0), id).toBe(true);
                }
            }
        }
    }
    checkView();
    play.advance(1 / 60, { ...input, lookX: .1 });
    expect(play.advance(1 / 60, input).camera.z).toBe(play.walkingView()!.z);
    play.factory!.use('Send cart');
    checkView();
    const walking = play.advance(1 / 60, { ...input, move: 1 });
    expect(walking.camera.z).toBe(play.walkingView()!.z);
});

it('routes a wider replacement drawing by its actual width even if its name and id say Small', () => {
    const world = example();
    const wide = world.objects.find((item) => item.id === 'shell-load-Large')!;
    const objects = world.objects.map((item) => item.id === 'shell-load-Small' ? { ...item, sketch: wide.sketch } : item);
    const { play, advance } = run({ ...world, objects });
    const poses = advance(200);
    expect(play.factory?.control.status).toBe('Large · Cart full');
    const cart = poses.find((pose) => pose.id === 'shell-cart')!;
    const shell = poses.find((pose) => pose.id === 'shell-load-Small')!;
    expect(shell).toMatchObject({ x: cart.x, z: cart.z });
});
