import * as THREE from 'three';
import { expect, it } from 'vitest';

import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { restingFriends } from '../../../../apps/fjordfall/src/scene/companions/homes/companion-homes.ts';
import { FogLamps } from '../../../../apps/fjordfall/src/scene/landscape/fog-lamps.ts';
import { Precipitation } from '../../../../apps/fjordfall/src/scene/landscape/precipitation.ts';
import { placeCompanionHome } from '../../../../apps/fjordfall/src/scene/rendering/stage-visitors.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('bay');
const first = createObject(world, 'a', { x: 0, z: 3 });
const second = createObject(world, 'b', { x: 5, z: 3 });
const house = { roof: 'Round', paint: 'Honey', left: 'Lantern', right: 'Flowers' } as const;

it('keeps the other roof and glowing lanterns when one cabin is removed', () => {
    const scene = new THREE.Scene();
    const weather = new Precipitation(scene);
    const stage = { scene, cabins: new Map(), weather, lamps: new FogLamps(), level: 1, disposed: false };
    const a = placeCompanionHome(stage, first, { design: house, away: false });
    const b = placeCompanionHome(stage, second, { design: house, away: false });
    const lights = () => scene.getObjectsByProperty('type', 'PointLight');
    const dry = (x: number) => weather.shelter.covers({ x, y: .2, z: 3 });
    expect(lights()).toHaveLength(4);
    expect(lights().every((light) => light.children.length === 1)).toBe(true);
    expect(dry(0)).toBe(true);
    expect(dry(5)).toBe(true);
    expect(dry(2.5)).toBe(false);
    b();
    expect(lights()).toHaveLength(2);
    expect(dry(0)).toBe(true);
    expect(dry(5)).toBe(false);
    a();
    expect(dry(0)).toBe(false);
    expect(lights()).toHaveLength(0);
});

it('fits each resting friend with its own growth, skipping missing and same-named foreign homes', () => {
    const sketch = { ...first.sketch, grid: Array(4096).fill(1) };
    const local = { ...world, objects: [{ ...first, sketch }, { ...second, sketch }, createObject(world, 'c', { x: 3, z: 8 })] };
    const original = structuredClone(local);
    const friend = { world: world.id, object: first.id, travelling: false, house, growing: true };
    const { objects, cabins } = restingFriends(local, [
        { ...friend, affection: { Greet: 1, Pet: 1, Play: 1 } },
        { ...friend, object: second.id, growing: false, house: { ...house, paint: 'Berry' } },
        { ...friend, object: 'c', world: 'away' },
        { ...friend, object: 'missing' }
    ]);
    expect(cabins.map((c) => c.house.paint)).toEqual(['Honey', 'Berry']);
    expect(objects).toHaveLength(3);
    expect(objects[0]).toMatchObject({ growth: 'Bloom', id: first.id });
    expect(objects[0].scale).toBeLessThan(objects[1].scale!);
    expect(objects[1]).not.toHaveProperty('growth');
    expect(objects[2]).toBe(local.objects[2]);
    expect(local).toEqual(original);
});

it('walks past the fitted cabin friend and restores its original solid body on forgetting', () => {
    const giant = { ...first, x: 1.65, solid: true, sketch: { ...first.sketch, grid: Array(4096).fill(1) } };
    const local = { ...world, objects: [giant, second] };
    const saved = structuredClone(local);
    const friend = { world: world.id, object: giant.id, travelling: false, house };
    const play = new SoloPlay(local);
    const selected = { home: second, travelling: true, here: true };
    play.setCompanion({ ...selected, resting: restingFriends(local, [friend]).passive });
    const walk = (move: number) => {
        for (let i = 0; i < 120; i++) {
            play.advance(1 / 60, { ...idleInput, move });
        }
        return play.walkingView()!.z;
    };
    expect(walk(1)).toBeLessThan(giant.z);
    expect(play.advance(0, idleInput).poses.find((pose) => pose.id === giant.id)).toMatchObject({ x: giant.x, z: giant.z });
    walk(-1);
    play.setCompanion({ ...selected, resting: [] });
    expect(walk(1)).toBeGreaterThan(giant.z);
    expect(local).toEqual(saved);
});
