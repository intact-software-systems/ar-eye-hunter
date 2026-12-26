import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { colourIds } from '../../../../apps/fjordfall/src/games/creative/lost-colours.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { hasShellBank } from '../../../../apps/fjordfall/src/terrain/shell-bank.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const terrain = starterTerrain('Archipelago');
const shore = { ...createWorld('bank'), terrain, sketch: createTrout() };

it('explains the low branch on foot and clears the hint on retreat or free flight', () => {
    const play = new SoloPlay(shore);
    play.exploreShore();
    for (let i = 0; i < 38; i++) {
        play.advance(1 / 60, { ...idleInput, strafe: -1 });
    }
    for (let i = 0; i < 90; i++) {
        play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(play.advance(0, idleInput).message).toMatch(/Fallen branch.*around.*drive.*fly/);
    expect(play.advance(0, idleInput, 'Fly').message).not.toMatch(/Fallen branch/);
    for (let i = 0; i < 45; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const clear = play.advance(0, idleInput);
    expect(clear.message).not.toMatch(/Fallen branch/);
    expect(clear.branchLift).toBe(0);
});

it('leaves the route clear outside a free visit, including a creative challenge on the identical shore', () => {
    const free = new SoloPlay(shore);
    const unopened = free.advance(1 / 60, idleInput);
    expect(unopened.branchLift).toBeUndefined();
    expect(unopened.shellBank).toBeUndefined();
    free.exploreShore();
    expect(free.advance(1 / 60, idleInput).branchLift).toBe(0);

    const rescue = { ...instantiate(shore, 'Rescue'), terrain };
    const objects = colourIds.map((id, i) => createObject(shore, id, { x: 24 + i * 6, z: 2 }));
    for (
        const restricted of [
            new SoloPlay(shore, undefined, { mode: 'trial' }),
            new SoloPlay(rescue),
            new SoloPlay({ ...shore, objects })
        ]
    ) {
        restricted.exploreShore();
        const frame = restricted.advance(1 / 60, idleInput);
        expect(frame.branchLift).toBeUndefined();
        expect(frame.shellBank).toBeUndefined();
    }
});

it('leaves a player-built crossing alone, including a drawing or a terrain edit at the fork', () => {
    const item = createObject(shore, 'hut', { x: -2.5, z: 13.5 });
    const edited = { ...terrain, edits: { ...terrain.edits, '-3,0,13': 'Wood' as const } };
    for (const world of [{ ...shore, objects: [item] }, { ...shore, terrain: edited }]) {
        const play = new SoloPlay(world);
        play.exploreShore();
        const frame = play.advance(1 / 60, idleInput);
        expect(frame.branchLift).toBeUndefined();
        expect(frame.shellBank).toBe(true);
    }
});

it('keeps the original shore and its obstacle when a flying visitor appears above the water', () => {
    const glider = setAbility(createObject(shore, 'glider', { x: 2, z: 25 }), 'Fly', true);
    const play = new SoloPlay({ ...shore, objects: [glider] });
    play.exploreShore();
    play.startAtCreation(glider.id);
    const home = createObject(shore, 'friend', { x: 80, z: 90 });
    const visitor = play.setCompanion({ home, travelling: true, here: false, movement: 'Fly' });
    expect(visitor).toBeDefined();
    // This companion looks like a static drawing to a second probe of the display list.
    expect(hasShellBank(terrain, [{ item: visitor! }])).toBe(false);
    const frame = play.advance(1 / 60, idleInput);
    expect(frame.branchLift).toBe(0);
    expect(frame.shellBank).toBe(true);
});

it('a parked drawing beside the fork does not lift the branch by itself', () => {
    const driver = setAbility(createObject(shore, 'car', { x: -2.5, z: 12 }), 'Drive', true);
    const play = new SoloPlay({ ...shore, objects: [driver] });
    play.exploreShore();
    play.startAtCreation(driver.id);
    const first = play.advance(0, idleInput);
    expect(first.occupied).toBe(driver.id);
    expect(first.branchLift).toBe(0);
    for (let i = 0; i < 45; i++) {
        play.advance(1 / 60, idleInput);
    }
    const parked = play.advance(0, idleInput);
    expect(parked.poses[0].z).toBe(driver.z);
    expect(parked.branchLift).toBe(0);
});

it('leaves the branch in place while driving away, then lifts it on approach', () => {
    const driver = setAbility(createObject(shore, 'car', { x: -2.5, z: 12 }), 'Drive', true);
    const play = new SoloPlay({ ...shore, objects: [driver] });
    play.exploreShore();
    play.startAtCreation(driver.id);
    for (let i = 0; i < 35; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const away = play.advance(0, idleInput);
    expect(away.poses[0].z).toBeLessThan(driver.z);
    expect(away.branchLift).toBe(0);
    for (let i = 0; i < 180; i++) {
        play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(play.advance(0, idleInput).branchLift).toBe(1);
    play.exploreShore();
    expect(play.advance(0, idleInput).branchLift).toBe(1);
});
