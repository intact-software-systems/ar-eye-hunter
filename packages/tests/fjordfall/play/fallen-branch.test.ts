import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay, type PlayInput } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const island = { ...createWorld('bank'), terrain: starterTerrain('Archipelago') };
function advance(play: SoloPlay, ticks: number, input: Partial<PlayInput>) {
    for (let i = 0; i < ticks; i++) {
        play.advance(1 / 60, { ...idleInput, ...input });
    }
    return play.advance(0, idleInput);
}

it('gives an empty-handed walker a longer clear route around the fallen branch', () => {
    const play = new SoloPlay(island);
    play.exploreShore();
    advance(play, 38, { strafe: -1 });
    expect(play.walkingView()?.x).toBeCloseTo(-2.5, 1);
    advance(play, 90, { move: -1 });
    expect(play.walkingView()?.z).toBeLessThan(13.5);
    advance(play, 44, { strafe: 1 });
    advance(play, 56, { move: -1 });
    expect(play.walkingView()?.z).toBeGreaterThan(16);
    expect(island.objects).toEqual([]);
});

for (const ability of ['Drive', 'Fly'] as const) {
    it(ability + ' can get past with just the drawing and no stored library', () => {
        const model = { ...createObject(island, 'art', { x: -2.5, z: 8 }), turns: 2, sketch: createTrout() };
        const play = new SoloPlay({ ...island, objects: [setAbility(model, ability, true)] });
        play.exploreShore();
        play.startAtCreation('art');
        if (ability === 'Fly') {
            advance(play, 45, { lift: 1 });
        }
        const frame = advance(play, 120, { move: 1 });
        expect(frame.poses[0].z).toBeGreaterThan(14);
        expect(frame.branchLift).toBe(ability === 'Fly' ? 0 : 1);
    });
}
