import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const bay = createWorld('bay');
const drawing = { ...createObject(bay, 'shoe', { x: 0, z: 7.6 }), sketch: createTrout() };
const shoe = { ...setAbility(drawing, 'Fly', true), worldEffect: 'Rainbow trail' } as const;
const world = { ...bay, objects: [shoe] };
const tick = 1 / 60;

it('stores one effect on a drawing and rejects unknown or simultaneous effects', () => {
    for (const worldEffect of ['Rainbow trail', 'Rain', 'Warmth', 'Open flowers', 'Stars', 'Call companion']) {
        const scene = { ...bay, objects: [{ ...shoe, worldEffect }] };
        expect(inspectWorld(JSON.parse(JSON.stringify(scene))).world).toEqual(scene);
    }
    for (const worldEffect of ['Bridge', ['Stars', 'Rain']]) {
        expect(inspectWorld(JSON.parse(JSON.stringify({ ...bay, objects: [{ ...drawing, worldEffect }] }))).world).toBeUndefined();
    }
});

it('keeps flight and lights independent of a temporary effect and stops after moving away', () => {
    const play = new SoloPlay(world);
    play.advance(tick, idleInput);
    expect(play.effectControl()?.kind).toBe('Rainbow trail');
    play.changeEffect('shoe', true);
    const seated = play.advance(tick, { ...idleInput, interact: true });
    expect(seated.occupied).toBe('shoe');
    expect(seated.effect).toEqual({ source: 'shoe', kind: 'Rainbow trail', radius: 4, startTick: 1, endTick: 721 });
    expect(seated.poses[0].lit).toBe(false);
    const higher = play.advance(tick, { ...idleInput, lights: true, lift: 1 });
    expect(higher.poses[0].lit).toBe(true);
    expect(higher.poses[0].y).toBeGreaterThan(0);
    expect(higher.effect).toEqual(seated.effect);
    play.changeEffect('shoe', false);
    expect(play.advance(tick, idleInput).effect).toBeUndefined();
});

it('expires after twelve simulated seconds, even if the drawing leaves reach', () => {
    const play = new SoloPlay(world);
    play.advance(0, idleInput);
    play.changeEffect('shoe', true);
    for (let i = 0; i < 719; i++) {
        play.advance(tick, { ...idleInput, move: -1 });
    }
    expect(play.advance(0, idleInput).effect?.source).toBe('shoe');
    expect(play.effectControl()?.seconds).toBe(1);
    expect(play.advance(tick, idleInput).effect).toBeUndefined();
    expect(play.effectControl()).toBeUndefined();
});

it('redirects a nearby ground follower to the call and releases it on stop', () => {
    const fire = { ...drawing, worldEffect: 'Call companion', solid: false } as const;
    const follower = setAbility({ ...drawing, solid: false, id: 'wolf', x: 2.8 }, 'Follow', true);
    const play = new SoloPlay({ ...bay, objects: [fire, follower] });
    play.advance(0, idleInput);
    play.changeEffect(fire.id, true);
    let frame = play.advance(tick, idleInput);
    for (let i = 0; i < 30; i++) {
        frame = play.advance(tick, idleInput);
    }
    expect(frame.effect?.kind).toBe('Call companion');
    expect(frame.poses[1].x).toBeLessThan(1.2);
    expect(frame.poses[1].z).toBe(7.6);
    play.changeEffect(fire.id, false);
    expect(play.advance(tick, idleInput).poses[1].z).toBeGreaterThan(7.6);
});

it('lets a swimmer start in Follow and stop in Become without interrupting steering', () => {
    const terrain = createTerrain('Archipelago', 256, 715);
    const { water } = lagoonSites(terrain, { radius: 2.3, height: 2 })[0];
    const fish = { ...drawing, ...water, worldEffect: 'Stars', swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] } } as const;
    const play = new SoloPlay({ ...bay, terrain, objects: [fish] });
    const follow = { id: fish.id, mode: 'Follow' } as const;
    const steer = { id: fish.id, mode: 'Become' } as const;
    const start = play.advance(0, idleInput, follow);
    play.changeEffect(fish.id, true, follow);
    const moving = play.advance(tick, { ...idleInput, move: 1 }, steer);
    expect(moving.effect?.kind).toBe('Stars');
    expect(moving.poses[0].x).not.toEqual(start.poses[0].x);
    play.changeEffect(fish.id, false, steer);
    expect(play.advance(tick, idleInput, steer).effect).toBeUndefined();
});

it('gives a decorative rainbow no walking support across open water', () => {
    const arch = { ...drawing, x: 9, z: -4.5, solid: false, worldEffect: 'Rainbow trail' } as const;
    function walk(active: boolean) {
        const play = new SoloPlay({ ...bay, objects: [arch] });
        play.restoreWalk({ x: 9, z: -2, yaw: 0, pitch: 0, thirdPerson: false });
        play.advance(0, idleInput);
        if (active) {
            play.changeEffect(arch.id, true);
        }
        for (let i = 0; i < 100; i++) {
            play.advance(tick, { ...idleInput, move: 1 });
        }
        expect(!!play.advance(0, idleInput).effect).toBe(active);
        return play.walkingView()?.z;
    }
    const shore = walk(false);
    expect(shore).toBeLessThan(-5);
    expect(shore).toBeGreaterThan(-6);
    expect(walk(true)).toBe(shore);
});

it('rejects a stale start, lets Stop follow the player and starts the next visit idle', () => {
    const play = new SoloPlay(world);
    play.advance(0, idleInput);
    play.changeEffect('missing', true);
    expect(play.advance(tick, idleInput).effect).toBeUndefined();
    play.changeEffect(shoe.id, true);
    for (let i = 0; i < 90; i++) {
        play.advance(tick, { ...idleInput, move: -1 });
    }
    expect(play.effectControl()?.active).toBe(true);
    expect(new SoloPlay(world).advance(0, idleInput).effect).toBeUndefined();
    play.changeEffect(shoe.id, false);
    expect(play.advance(tick, idleInput).effect).toBeUndefined();
    expect(play.effectControl()).toBeUndefined();
});

it('frames the drawing and surrounding flower bed in a portrait effect trial', () => {
    const trout = { ...drawing, worldEffect: 'Open flowers' } as const;
    const play = new SoloPlay({ ...bay, objects: [trout] }, trout.id, { mode: 'trial', test: 'World effect' });
    const aspect = 390 / 844;
    play.startAtCreation(trout.id, 1);
    const frame = play.advance(tick, { ...idleInput, aspect });
    const { camera } = frame;
    const planes = frustum({ ...camera, aspect });
    for (const dx of [-3, 3]) {
        for (const dz of [-1, 1]) {
            const point = { x: trout.x + dx - camera.x, y: .34 - camera.y, z: trout.z + dz - camera.z };
            expect(planes.every((plane) => plane(point) > 0)).toBe(true);
        }
    }
});

it('keeps the trial camera and the view to the drawing clear of high ground behind the spawn', () => {
    const terrain = createTerrain('Grasslands', 256, 14);
    const edits: Record<string, 'Rock'> = {};
    for (let z = 14; z < 26; z++) {
        edits['0,10,' + z] = 'Rock';
    }
    const trial = { ...world, terrain: { ...terrain, edits } };
    const play = new SoloPlay(trial, shoe.id, { mode: 'trial', test: 'World effect' });
    const { camera } = play.advance(0, { ...idleInput, aspect: 390 / 844 });
    expect(camera.z).toBeLessThan(14);
});
