import * as THREE from 'three';
import { expect, it } from 'vitest';

import { Daylight } from '../../../../../apps/fjordfall/src/scene/landscape/daylight.ts';
import { computeMeadow } from '../../../../../apps/fjordfall/src/scene/landscape/meadow/compute-meadow.ts';
import { TerrainMesh } from '../../../../../apps/fjordfall/src/scene/landscape/terrain-mesh.ts';
import { createTerrain, type Terrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { SPAWN } from '../../../../../apps/fjordfall/src/world/cove.ts';

const valley = createTerrain('Grasslands', 256, 715);
const center = new THREE.Vector3();
const view = { level: 2, skyVisible: true, reduced: false, seconds: 60 };

it('keeps summer light above the horizon through midnight without overriding fixed night or rain', () => {
    const light = new Daylight(new THREE.Scene());
    const summer = { ...valley, season: 'Summer' } as const;
    light.illuminate(summer, center, view);
    expect(light.sun.position.clone().normalize().y).toBeLessThan(.35);
    expect(light.sun.color.r).toBeGreaterThan(light.sun.color.b * 2);
    light.illuminate({ ...summer, dayCycleMinutes: 2 }, center, view);
    expect(light.night).toBe(false);
    expect(light.sun.position.y).toBeGreaterThan(0);
    light.illuminate({ ...summer, night: true, weather: 'Rain' }, center, view);
    expect(light.night).toBe(true);
    expect(light.sun.color.b).toBeGreaterThan(light.sun.color.r);
    expect(light.precipitation).toBe('Rain');
});

it('rolls mist only on moving autumn skies, respects zero fog and resets on clearing', () => {
    const light = new Daylight(new THREE.Scene());
    const autumn = { ...valley, season: 'Autumn' } as const;
    light.illuminate(valley, center, view);
    const clear = light.fog.density;
    for (const settings of [view, { ...view, reduced: true }, { ...view, level: 0 }]) {
        light.illuminate(autumn, center, settings);
        const mist = light.fog.density;
        expect(mist).toBeGreaterThan(clear);
        light.illuminate(autumn, center, { ...settings, seconds: 13 });
        expect(light.fog.density !== mist).toBe(settings === view);
    }
    light.illuminate({ ...autumn, fog: 0 }, center, view);
    expect(light.fog.density).toBe(0);
    light.illuminate(valley, center, view);
    expect(light.fog.density).toBe(clear);
});

it('flowers more densely in spring without planting over a pond or the approach to spawn', () => {
    const world: Terrain = { ...valley, season: 'Spring', edits: { '6,-1,6': 'Water' } };
    const site = { world, spawn: SPAWN, clearings: [] };
    const origin = { x: 0, z: 0 };
    const flowers = computeMeadow(site, origin).Flowers;
    expect(flowers.length).toBeGreaterThan(computeMeadow({ ...site, world: valley }, origin).Flowers.length);
    for (const { x, z } of flowers) {
        expect(Math.hypot(x - SPAWN.x, z - SPAWN.z)).toBeGreaterThan(2.5);
        expect([Math.floor(x), Math.floor(z)]).not.toEqual([6, 6]);
    }
});

it('changes exposed grass through all four seasons and leaves painted roads and footing intact', () => {
    const mesh = new TerrainMesh();
    const world: Terrain = { ...valley, edits: { '3,-1,4': 'Road' } };
    function sample(terrain: Terrain, x: number) {
        mesh.update(terrain, { x, z: 4 }, 0);
        mesh.buildNext();
        const ray = new THREE.Raycaster(new THREE.Vector3(x + .5, 10, 4.5), new THREE.Vector3(0, -1, 0));
        const [hit] = ray.intersectObjects<THREE.Mesh>(mesh.children);
        expect(hit.point.y).toBe(0);
        return new THREE.Color().fromBufferAttribute(hit.object.geometry.getAttribute('color'), hit.face!.a);
    }
    const grass = sample(world, 4);
    const road = sample(world, 3);
    const colours = new Set([grass.getHex()]);
    for (const season of ['Spring', 'Summer', 'Autumn', 'Winter'] as const) {
        const terrain = { ...world, season };
        const colour = sample(terrain, 4);
        colours.add(colour.getHex());
        expect(sample(terrain, 3)).toEqual(road);
        if (season === 'Winter') {
            expect(colour.b).toBeGreaterThan(.75);
        }
    }
    expect(colours.size).toBe(5);
    expect(sample(world, 4)).toEqual(grass);
    mesh.dispose();
});

it('frosts the same transparent lake only with winter ice enabled, including Low', () => {
    const light = new Daylight(new THREE.Scene());
    const mesh = new TerrainMesh();
    const lake: Terrain = { ...valley, season: 'Winter', edits: { '4,-1,4': 'Water' } };
    function surface(terrain: Terrain, level: number) {
        mesh.update(terrain, { x: 4, z: 4 }, 0);
        mesh.buildNext();
        mesh.lightWater(light, { depth: 0, seconds: 0, level, clear: true });
        const ray = new THREE.Raycaster(new THREE.Vector3(4.5, 10, 4.5), new THREE.Vector3(0, -1, 0));
        const [hit] = ray.intersectObjects<THREE.Mesh>(mesh.children);
        expect(hit.point.y).toBe(0);
        const material = [hit.object.material].flat()[hit.face!.materialIndex];
        expect(material).toMatchObject({ transparent: true, depthWrite: false });
        return material.opacity;
    }
    for (const level of [0, 2]) {
        const clear = surface(lake, level);
        const ice = surface({ ...lake, iceWalking: true }, level);
        expect(ice).toBeGreaterThan(clear);
        expect(ice).toBeLessThan(.6);
        expect(surface({ ...lake, season: 'Summer', iceWalking: true }, level)).toBe(clear);
        expect(surface(lake, level)).toBe(clear);
    }
    mesh.dispose();
});
