import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { ReturnToPlay } from '../../../../apps/fjordfall/src/controls/return-to-play.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const bay = createWorld('cove');
const source = { ...createObject(bay, 'wand', { x: 5, z: 7 }), sketch: createTrout(), worldEffect: 'Rainbow bridge' } as const;
const cove = { ...bay, objects: [source] };
const step = 1 / 60;
const forward = { ...idleInput, move: 1 };
const bank = { x: 9, z: -2, yaw: 0, pitch: 0, thirdPerson: false };

it('keeps an explicit crossing choice, without persisting a span', () => {
    expect(inspectWorld(JSON.parse(JSON.stringify(cove))).world).toEqual(cove);
    const play = new SoloPlay(cove);
    play.restoreWalk(bank);
    play.changeEffect(source.id, true);
    expect(play.advance(0, idleInput).rainbowBridge?.direction).toBe('North');
    expect(new SoloPlay(cove).advance(0, idleInput).rainbowBridge).toBeUndefined();
});

it('holds the same bridge while paused or occupied, then permits Stop on the far bank', () => {
    const play = new SoloPlay(cove);
    play.restoreWalk(bank);
    play.changeEffect(source.id, true);
    const span = play.advance(0, idleInput).rainbowBridge;
    expect(span?.start).toMatchObject({ x: 9, z: -2 });
    for (let i = 0; i < 180; i++) {
        play.advance(step, forward);
    }
    expect(play.walkingView()?.z).toBeCloseTo(-14);
    play.changeEffect(source.id, false);
    expect(play.advance(0, idleInput).rainbowBridge).toEqual(span);
    for (let i = 0; i < 145; i++) {
        play.advance(.083, idleInput);
    }
    expect(play.advance(0, idleInput).rainbowBridge).toEqual(span);
    for (let i = 0; i < 150; i++) {
        play.advance(step, forward);
    }
    expect(play.walkingView()?.z).toBeCloseTo(-24);
    expect(play.effectControl()?.active).toBe(true);
    play.changeEffect(source.id, false);
    expect(play.advance(0, idleInput).rainbowBridge).toBeUndefined();
});

it('blocks a cast with no gap or a distant drawing and excludes free flight', () => {
    const play = new SoloPlay(cove);
    play.restoreWalk({ ...bank, x: 0 });
    play.changeEffect(source.id, true);
    expect(play.advance(0, idleInput).rainbowBridge).toBeUndefined();
    expect(play.effectControl()).toMatchObject({ issue: expect.stringMatching(/steel bridge/) });
    play.restoreWalk(bank);
    play.changeEffect(source.id, true, 'Fly');
    expect(play.advance(0, idleInput).rainbowBridge).toBeUndefined();
    play.restoreWalk({ ...bank, z: -23, yaw: Math.PI });
    expect(play.effectControl()).toBeUndefined();
});

it('resumes Quick build on the starting bank mid-crossing and in place after crossing an editable ravine', () => {
    const edits: Record<string, 'Air'> = {};
    for (let x = -2; x <= 2; x++) {
        edits[x + ',-1,0'] = 'Air';
        edits[x + ',-2,0'] = 'Air';
    }
    const terrain = { ...createTerrain('Blank world', 256, 1), edits };
    const world = { ...cove, terrain };
    const play = new SoloPlay(world);
    const start = { ...bank, x: 0, z: 2 };
    play.restoreWalk(start);
    play.changeEffect(source.id, true);
    expect(play.advance(0, idleInput).rainbowBridge?.direction).toBe('North');
    for (let i = 0; i < 24; i++) {
        play.advance(step, forward);
    }
    const back = new ReturnToPlay();
    const live = play.walkingView()!;
    expect(live.z).toBeCloseTo(.4);
    expect(back.remember(world, undefined, play)?.z).toBeCloseTo(live.z - 4);
    expect(play.walkingView()).toEqual(live);
    const resumed = new SoloPlay(world);
    back.resume(world, resumed);
    expect(resumed.walkingView()).toEqual(start);
    const frame = resumed.advance(step, idleInput);
    expect(frame.rainbowBridge).toBeUndefined();
    expect(frame.camera.y).toBeCloseTo(1.6);

    for (let i = 24; i < 60; i++) {
        play.advance(step, forward);
    }
    expect(play.walkingView()?.z).toBeCloseTo(-2);
    back.remember(world, undefined, play);
    const across = new SoloPlay(world);
    back.resume(world, across);
    expect(across.walkingView()).toEqual(play.walkingView());
});

it('keeps an isolated pillar mid-crossing out of Stop and Quick build return points', () => {
    const edits: Record<string, 'Air'> = {};
    for (let x = -4; x <= 4; x++) {
        for (let z = -8; z <= 0; z++) {
            if (x === 0 && z === -4) {
                continue;
            }
            for (let y = -4; y < 0; y++) {
                edits[[x, y, z].join(',')] = 'Air';
            }
        }
    }
    const world = { ...cove, terrain: { ...createTerrain('Blank world', 256, 1), edits } };
    const play = new SoloPlay(world);
    const start = { ...bank, x: .5, z: 2 };
    play.restoreWalk(start);
    play.changeEffect(source.id, true);
    expect(play.effectControl()).toMatchObject({ active: true, issue: '', bridge: { end: { z: -8.5 } } });
    for (let i = 0; i < 83; i++) {
        play.advance(step, forward);
    }
    expect(Math.floor(play.walkingView()!.z)).toBe(-4);
    const back = new ReturnToPlay();
    back.remember(world, undefined, play);
    const resumed = new SoloPlay(world);
    back.resume(world, resumed);
    expect.soft(resumed.walkingView()).toEqual(start);
    play.changeEffect(source.id, false);
    expect(play.effectControl()).toMatchObject({ active: true, issue: 'Finish crossing before you stop.' });
    for (let i = 83; i < 156; i++) {
        play.advance(step, forward);
    }
    expect(play.walkingView()?.z).toBeCloseTo(-8.4);
    play.changeEffect(source.id, false);
    expect(play.advance(0, idleInput).rainbowBridge).toBeUndefined();
});

it('starts a bridge trial beside the existing bridge on foot even for a flying drawing', () => {
    const fly = setAbility({ ...source, x: 0 }, 'Fly', true);
    const play = new SoloPlay({ ...bay, objects: [fly] }, fly.id, { mode: 'trial', test: 'World effect' });
    play.startAtCreation(fly.id, .45);
    expect(play.advance(0, idleInput).occupied).toBeUndefined();
    expect(play.effectControl()).toMatchObject({ kind: 'Rainbow bridge', direction: 'North', issue: '' });
});

it('keeps a swimmer meal visible and the bridge fixed through Follow and free flight', () => {
    const edits: Record<string, 'Water'> = {};
    for (let x = -5; x < 5; x++) {
        for (let z = -7; z <= 0; z++) {
            for (let y = -1; y >= -5; y--) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    const terrain = { ...createTerrain('Blank world', 256, 1), edits };
    const fish = { ...source, solid: false, x: 0, z: -3, speed: 2, swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] } } as const;
    const play = new SoloPlay({ ...bay, terrain, objects: [fish] });
    play.restoreWalk({ ...bank, x: 0, z: 2 });
    const follow = { id: fish.id, mode: 'Follow' } as const;
    play.changeEffect(fish.id, true, follow);
    expect(play.advance(0, idleInput, follow).rainbowBridge).toBeUndefined();
    play.changeEffect(fish.id, true);
    const span = play.advance(0, idleInput).rainbowBridge;
    expect(span?.direction).toBe('North');
    expect(play.feed(fish.id)).toBe(true);
    const meal = play.advance(step, idleInput, follow);
    expect(meal.rainbowBridge).toEqual(span);
    expect(meal.food).toBeDefined();
    expect(play.advance(step, forward, 'Fly').rainbowBridge).toEqual(span);
});
