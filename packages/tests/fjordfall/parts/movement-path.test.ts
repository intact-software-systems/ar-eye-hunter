import { expect, it } from 'vitest';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { movementPath } from '../../../../apps/fjordfall/src/parts/movement-path.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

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
