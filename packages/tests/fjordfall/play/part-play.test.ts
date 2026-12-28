import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import type { ObjectPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const world = createWorld('bay');
const sketch = createTrout();
const pivot = sketch.grid.findIndex(Boolean);
const wing: ObjectPart = {
    id: 'blade',
    name: 'Blade',
    blocks: [pivot],
    pivot,
    axis: 'x',
    travel: 1,
    locked: false,
    hidden: false,
    light: '#ffee00',
    ability: 'Manual',
    clip: {
        name: 'Flap',
        duration: 1,
        speed: 1,
        loop: true,
        reverse: false,
        repeat: 1,
        keys: [{ time: 0, translation: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }, { time: 1, translation: [0, 1, 0], rotation: [0, 90, 0], scale: 1 }]
    }
};
const item = {
    ...createObject(world, 'bird', { x: 0, z: 7.6 }),
    sketch,
    rules: [{ id: 'press', trigger: 'Interact', actions: [{ kind: 'Start animation', name: 'blade', target: 'self' }] }]
} as const;
it('refuses dangling clip references and starts the correct part on interaction', () => {
    expect(validateWorld({ ...world, objects: [item] })).toContain('Choose an animated part.');
    const scene = { ...world, objects: [{ ...item, parts: [wing] }] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    const first = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(first.poses[0].animations).toEqual([{ id: 'blade', start: 1 }]);
    expect(play.advance(1 / 60, idleInput).tick).toBe(2);
});
