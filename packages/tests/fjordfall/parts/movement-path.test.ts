import { expect, it } from 'vitest';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { movementPath, nextStop, type PathLesson } from '../../../../apps/fjordfall/src/parts/movement-path.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

it('keeps other abilities, respects movement owners and follows valid terrain points', () => {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const item = setAbility(createObject(world, 'fish', { x: 0, z: 5 }), 'Bounce', true);
    const route = [{ x: 3, z: 5 }];
    expect(movementPath(setAbility(item, 'Drive', true), route, world).problem).toContain('Drive');
    expect(movementPath(item, Array(33).fill(route[0]), world).problem).toBeTruthy();
    expect(movementPath(item, [{ x: -5000, z: 5 }], world).problem).toBeTruthy();
    const moved = movementPath(item, route, world).item!;
    expect(moved.abilities?.enabled).toEqual(['Bounce', 'Move']);
    const level = { ...world, objects: [moved] };
    expect(validateWorld(level)).toEqual([]);
    const play = new SoloPlay(level);
    expect(play.advance(.1, idleInput).poses[0].x).toBeGreaterThan(0);
});

it('waits at a stop until I come within four metres and pauses when I walk away', () => {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const item = setAbility(createObject(world, 'helper', { x: 0, z: 5 }), 'Bounce', true);
    const route = [{ x: 6, z: 5 }, { x: 6, z: 2 }];
    const moved = movementPath(item, route, world).item!;
    const taught = { ...moved, abilities: { ...moved.abilities!, moveNearby: true as const } };
    const invalid = { ...item, abilities: { ...item.abilities!, moveNearby: true as const } };
    expect(inspectWorld({ ...world, objects: [invalid] }).world).toBeUndefined();
    const saved = inspectWorld(JSON.parse(JSON.stringify({ ...world, objects: [taught] })));
    expect.assert(saved.world);
    const play = new SoloPlay(saved.world);
    const tick = () => play.advance(.1, idleInput).poses[0].x;
    expect(tick()).toBe(0);
    const view = { x: 0, z: 8, yaw: 0, pitch: 0, thirdPerson: false };
    play.restoreWalk(view);
    const moving = tick();
    expect(moving).toBeGreaterThan(0);
    play.restoreWalk({ ...view, z: 14 });
    expect(tick()).toBe(moving);
    play.restoreWalk(view);
    expect(tick()).toBeGreaterThan(moving);
    expect(setAbility(taught, 'Move', false).abilities?.moveNearby).toBeUndefined();
});

it('tests one stop at a time and loops back to home without altering the route', () => {
    const lesson: PathLesson = { kind: 'Path', points: [{ x: 2, z: 4 }, { x: 3, z: 6 }], nearby: true };
    const first = nextStop(lesson);
    expect(first.cursor).toBe(0);
    expect(nextStop(first).cursor).toBe(1);
    const home = nextStop(nextStop(first));
    expect(home.cursor).toBeUndefined();
    expect(home.points).toEqual(lesson.points);
});
