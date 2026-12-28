import { expect, it } from 'vitest';

import { createShellMemory } from '../../../../apps/fjordfall/src/controls/session/rendering/create-shell-memory.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { CompanionChoice } from '../../../../apps/fjordfall/src/world/companion-choice.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

function outing() {
    const world = { ...createWorld('bay'), terrain: starterTerrain('Archipelago') };
    const source = { ...createObject(world, 'fish', { x: 0, z: 7 }), sketch: createTrout() };
    const home = { ...createWorld('home'), objects: [source] };
    const choice = new CompanionChoice(async () => {
        throw new Error('Only session memory is available');
    });
    void choice.choose({ world: home.id, object: source.id, travelling: true });
    const play = new SoloPlay(world);
    play.exploreShore();
    const visit = createShellMemory(play, choice);
    function walk(move: number, strafe: number, steps: number) {
        for (let i = 0; i < steps; i++) {
            visit(play.advance(1 / 60, { ...idleInput, move, strafe }), [home]);
        }
    }
    return { play, source, choice, walk };
}

it.each(['Fly', 'Ground'] as const)('remembers one shell with the present %s friend', (movement) => {
    const { play, source, choice, walk } = outing();
    play.setCompanion({ home: source, here: false, travelling: true, movement });
    walk(-1, 0, 100);
    expect(choice.snapshot().bond?.discoveries).toBeUndefined();
    walk(0, -1, 38);
    walk(0, 0, 200);
    expect(choice.snapshot().bond?.discoveries).toEqual(['Shell']);
});

it('cannot credit another drawing with the same id or a solo visit', () => {
    const { play, source, choice, walk } = outing();
    walk(-1, 0, 100);
    walk(0, -1, 38);
    expect(choice.snapshot().bond?.discoveries).toBeUndefined();
    play.setCompanion({ home: { ...source }, here: false, travelling: true });
    walk(0, 0, 200);
    expect(choice.snapshot().bond?.discoveries).toBeUndefined();
});
