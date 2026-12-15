import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { withGait } from '../../../../apps/fjordfall/src/abilities/travel-design.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const base = { ...createWorld('home'), sketch: createTrout() };
const source = withGait(setAbility(createObject(base, 'fish', { x: 0, z: -4 }), 'Drive', true), 'Walk', 0xff1234);
const home = { ...base, objects: [source] };

function walk(play: SoloPlay, ticks: number) {
    for (let i = 0; i < ticks; i++) {
        play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    return play.advance(0, idleInput);
}

it('lets the chosen drawing follow on its own legs and rest at its saved position without resetting the player', () => {
    const saved = structuredClone(home);
    const play = new SoloPlay(home);
    expect(play.setCompanion(source, true, true)?.sketch).toEqual(source.sketch);
    const frame = walk(play, 60);
    expect(frame.poses).toHaveLength(1);
    expect(frame.poses[0].z).toBeGreaterThan(source.z);
    expect(frame.poses[0].travel?.metres).toBeGreaterThan(0);
    const player = play.walkingView();
    play.setCompanion(source, false, true);
    expect(walk(play, 0).poses[0]).toMatchObject({ x: source.x, z: source.z });
    expect(play.walkingView()).toEqual(player);
    expect(walk(play, 45).poses[0].z).toBe(source.z);
    const cleared = new SoloPlay(home);
    cleared.setCompanion(source, true, true);
    cleared.setCompanion(undefined, false, false);
    cleared.startAtCreation(source.id);
    expect(walk(cleared, 0).occupied).toBe(source.id);
    expect(home).toEqual(saved);
});
