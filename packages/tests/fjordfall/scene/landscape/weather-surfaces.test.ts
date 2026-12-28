import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createCompanionHouse } from '../../../../../apps/fjordfall/src/scene/companions/homes/companion-house.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { Precipitation } from '../../../../../apps/fjordfall/src/scene/landscape/precipitation.ts';
import { WeatherShelter } from '../../../../../apps/fjordfall/src/scene/landscape/weather-shelter.ts';
import { WeatherSurfaces } from '../../../../../apps/fjordfall/src/scene/landscape/weather-surfaces/weather-surfaces.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const snow = { ...createTerrain('Snowlands', 256, 7), weather: 'Snow' } as const;
const rain = { ...createTerrain('Grasslands', 256, 7), weather: 'Rain' } as const;
const view = {
    weather: 'Rain' as const,
    center: new THREE.Vector3(0, 1.6, 10),
    level: 0,
    reduced: true,
    sky: new THREE.Color(0x8697ac),
    walker: undefined,
    companion: undefined,
    tick: 0
};

function instances(mesh: THREE.InstancedMesh) {
    const transforms: THREE.Matrix4[] = [];
    for (let i = 0; i < mesh.count; i++) {
        const transform = new THREE.Matrix4();
        mesh.getMatrixAt(i, transform);
        transforms.push(transform);
    }
    return transforms;
}

function createDrawing() {
    const item = createObject(createWorld('weather'), 'friend', { x: 0, z: 9 });
    const sketch = { ...item.sketch, overrides: { 0: 1 }, depth: 1 };
    const drawing = new CreationMesh({ ...item, sketch }, new THREE.MeshLambertMaterial());
    drawing.root.position.set(0, 0, 9);
    return drawing;
}

it.each(['leave play', 'clear skies'])('releases drawing cover on the first frame of %s', (transition) => {
    const weather = new Precipitation(new THREE.Scene());
    const drawing = createDrawing();
    drawing.root.position.y = 2;
    const point = { x: 0, y: 1, z: 9 };
    weather.draw(snow, { ...view, weather: 'Snow', seconds: 0 }, [drawing]);
    expect(weather.shelter.covers(point)).toBe(true);
    drawing.dispose();
    weather.draw(transition === 'leave play' ? undefined : snow, { ...view, weather: 'Clear', seconds: 0 }, []);
    expect(weather.shelter.covers(point)).toBe(false);
});

it('does not connect tracks across a companion disappearance during a paused frame', () => {
    const surface = new WeatherSurfaces(new WeatherShelter());
    const companion = createDrawing();
    const paused = { ...view, weather: 'Snow' as const };
    surface.draw(snow, { ...paused, companion });
    surface.draw(snow, paused);
    companion.root.position.x = 1;
    surface.draw(snow, { ...paused, companion, tick: 1 });
    expect(surface.tracks.count).toBe(0);
    companion.root.position.x = 1.5;
    surface.draw(snow, { ...paused, companion, tick: 2 });
    expect(surface.tracks.count).toBe(1);
    companion.dispose();
});

it('fills exposed grass hollows in play time, leaves water and sheltered ground alone and drains after rain', () => {
    const shelter = new WeatherShelter();
    const surface = new WeatherSurfaces(shelter);
    surface.draw(rain, { ...view, tick: 12, weather: 'Rain' });
    const start = instances(surface.puddles);
    surface.draw(rain, { ...view, tick: 240 });
    const full = instances(surface.puddles);
    expect(full.length).toBeGreaterThan(0);
    expect(full.length).toBeLessThanOrEqual(49);
    expect(full[0].getMaxScaleOnAxis()).toBeGreaterThan(start[0].getMaxScaleOnAxis());
    surface.draw(rain, { ...view, tick: 240 });
    expect(instances(surface.puddles)).toEqual(full);
    const [x, , z] = full[0].elements.slice(12, 15);
    const home = createCompanionHouse({ roof: 'Flat', paint: 'Berry', left: 'Empty', right: 'Empty' });
    home.position.set(x, 0, z);
    shelter.homes.add(new THREE.Box3().setFromObject(home));
    surface.draw(rain, { ...view, tick: 241 });
    expect(instances(surface.puddles)).not.toContainEqual(full[0]);
    shelter.homes.clear();
    const flooded = { ...rain, edits: { [[Math.floor(x), 0, Math.floor(z)].join(',')]: 'Water' as const } };
    surface.draw(flooded, { ...view, tick: 240 });
    expect(instances(surface.puddles)).not.toContainEqual(full[0]);
    surface.draw(rain, { ...view, tick: 240 });
    const clearing = { ...view, tick: 300, weather: 'Clear' as const };
    surface.draw(rain, clearing);
    expect(surface.puddles.count).toBeGreaterThan(0);
    surface.draw(rain, { ...clearing, tick: 900 });
    expect(surface.puddles.count).toBe(0);
});

it('alternates grounded prints by distance, skipping camera movement, jumps and gaps, then ages them away', () => {
    const surface = new WeatherSurfaces(new WeatherShelter());
    function walk(tick: number, z: number, y = 0) {
        surface.draw(snow, { ...view, weather: 'Snow', tick, walker: { x: 0, y, z } });
    }
    walk(0, 10);
    walk(12, 9.3);
    walk(24, 8.6);
    const marks = instances(surface.tracks);
    expect(marks).toHaveLength(2);
    expect(marks[0].elements[12] * marks[1].elements[12]).toBeLessThan(0);
    surface.draw(snow, { ...view, weather: 'Snow', center: new THREE.Vector3(5, 2, 6), tick: 24, walker: { x: 0, y: 0, z: 8.6 } });
    walk(36, 7.9, .4);
    walk(48, 7.2);
    walk(60, -2);
    expect(instances(surface.tracks)).toEqual(marks);
    walk(1500, -2);
    expect(surface.tracks.count).toBe(0);
    walk(1512, -1.3);
    expect(surface.tracks.count).toBe(1);
    surface.draw(rain, { ...view, tick: 1524, walker: { x: 0, y: 0, z: 0 } });
    surface.draw(rain, { ...view, tick: 1536, walker: { x: 0, y: 0, z: .7 } });
    expect(surface.tracks.count).toBe(1);
    surface.draw(rain, { ...view, tick: 1610, walker: { x: 0, y: 0, z: .7 } });
    expect(surface.tracks.count).toBe(0);
});

it('places snow and rain on the companion itself, following the mesh and respecting overhead cover', () => {
    const world = createWorld('friend');
    const grid = Array(4096).fill(0);
    grid.fill(1, 0, 10);
    const item = createObject(world, 'friend', { x: 0, z: 9 });
    const companion = new CreationMesh({ ...item, sketch: { ...item.sketch, grid, depth: 5 } }, new THREE.MeshLambertMaterial());
    const shelter = new WeatherShelter();
    const surface = new WeatherSurfaces(shelter);
    function move(x: number, tick: number) {
        companion.root.position.set(x, 0, 9);
        shelter.update([companion], view.center, 8);
        surface.draw(snow, { ...view, weather: 'Snow', tick, companion });
        return instances(surface.drops);
    }
    const first = move(0, 0);
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThanOrEqual(8);
    const moved = move(.6, 12);
    expect(moved[0].elements[12] - first[0].elements[12]).toBeCloseTo(.6);
    expect(surface.tracks.count).toBeGreaterThan(0);
    surface.draw(rain, { ...view, tick: 13, companion });
    expect(surface.drops.count).toBeGreaterThan(0);
    expect(surface.drops.material.color.getHex()).not.toBe(0xffffff);
    const roof = createCompanionHouse({ roof: 'Flat', paint: 'Berry', left: 'Empty', right: 'Empty' });
    roof.position.copy(companion.root.position);
    shelter.homes.add(new THREE.Box3().setFromObject(roof));
    expect(move(.6, 20)).toEqual([]);
    companion.dispose();
});

it('bounds tracks over repeated traversals, respects quality changes and clears the layer outside play', () => {
    const surface = new WeatherSurfaces(new WeatherShelter());
    for (let step = 0; step <= 140; step++) {
        const z = 10 - Math.abs(step % 20 - 10);
        surface.draw(snow, { ...view, weather: 'Snow', walker: { x: 0, y: 0, z }, level: 3, tick: step * 4 });
    }
    expect(surface.tracks.count).toBeGreaterThan(40);
    expect(surface.tracks.count).toBeLessThanOrEqual(64);
    surface.draw(snow, { ...view, tick: 560, weather: 'Snow' });
    expect(surface.tracks.count).toBeLessThanOrEqual(28);
    surface.draw(undefined, view);
    expect(surface.visible).toBe(false);
    surface.draw(snow, { ...view, tick: 561, weather: 'Snow' });
    expect(surface.tracks.count).toBe(0);
});

it('keeps a visible explorer sheltered from the breeze under solid drawings on clear days', () => {
    const weather = new Precipitation(new THREE.Scene());
    const drawing = createDrawing();
    drawing.root.position.y = 2;
    const explorer = new THREE.Vector3(0, 1, 9);
    const sunny = { ...view, weather: 'Clear' as const, seconds: 0, explorer };
    weather.draw(rain, sunny, [drawing]);
    weather.draw(rain, sunny, [drawing]);
    expect(weather.shelter.covers(explorer)).toBe(true);
    drawing.root.position.x = 2;
    weather.draw(rain, sunny, [drawing]);
    expect(weather.shelter.covers(explorer)).toBe(false);
    drawing.dispose();
});

for (const floor of ['Wood', 'Grass', 'Sand', 'Water'] as const) {
    it('marks grounded ' + floor + ' under the walker briefly without modifying terrain', () => {
        const terrain = { ...rain, weather: 'Clear' as const, season: 'Winter' as const, iceWalking: true, edits: { '0,-1,9': floor, '-1,-1,9': floor } };
        const before = JSON.stringify(terrain);
        const surface = new WeatherSurfaces(new WeatherShelter());
        function walk(tick: number, z: number) {
            surface.draw(terrain, { ...view, weather: 'Clear', tick, walker: { x: 0, y: 0, z } });
        }
        walk(0, 9.9);
        walk(12, 9.2);
        expect(surface.tracks.count).toBe(1);
        walk(310, 9.2);
        expect(surface.tracks.count).toBe(0);
        expect(JSON.stringify(terrain)).toBe(before);
    });
}

it('never prints an apparent path over open water', () => {
    const terrain = { ...rain, edits: { '0,-1,9': 'Water' as const, '-1,-1,9': 'Water' as const } };
    const surface = new WeatherSurfaces(new WeatherShelter());
    for (const [tick, z] of [[0, 9.9], [12, 9.2]]) {
        surface.draw(terrain, { ...view, tick, walker: { x: 0, y: 0, z } });
    }
    expect(surface.tracks.count).toBe(0);
});
