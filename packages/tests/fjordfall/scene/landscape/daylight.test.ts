import * as THREE from 'three';
import { expect, it } from 'vitest';

import { Daylight } from '../../../../../apps/fjordfall/src/scene/landscape/daylight.ts';
import { UnderwaterLight } from '../../../../../apps/fjordfall/src/scene/landscape/water/underwater-light.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';

const land = createTerrain('Fjordfall', 256, 7);
const center = new THREE.Vector3();

it('fades northern lights with the sky and clears them in weather, hidden views and outside terrain', () => {
    const light = new Daylight(new THREE.Scene());
    const terrain = { ...land, dayCycleMinutes: 2 as const };
    const view = { seconds: 0, level: 2, reduced: false, skyVisible: true };
    const sky = light.atmosphere;
    light.illuminate(terrain, center, view);
    expect(sky.visible).toBe(true);
    const { aurora } = sky.material.uniforms;
    expect(aurora.value).toBe(0);
    light.illuminate(terrain, center, { ...view, seconds: 36 });
    expect(aurora.value).toBeGreaterThan(0);
    expect(aurora.value).toBeLessThan(1);
    light.illuminate(terrain, center, { ...view, seconds: 60 });
    expect(aurora.value).toBe(1);
    light.illuminate({ ...land, night: true, weather: 'Snow' }, center, view);
    expect(aurora.value).toBe(0);
    light.illuminate(terrain, center, { ...view, skyVisible: false });
    expect(sky.visible).toBe(false);
    light.illuminate(undefined, center, view);
    expect(sky.visible).toBe(false);
});

it('keeps a still night on Low and with reduced motion and restores drifting curtains on High', () => {
    const light = new Daylight(new THREE.Scene());
    const night = { ...land, night: true };
    const view = { seconds: 12, level: 2, reduced: false, skyVisible: true };
    for (const settings of [{ ...view, reduced: true }, { ...view, level: 0 }, view]) {
        light.illuminate(night, center, settings);
        const { drift, aurora } = light.atmosphere.material.uniforms;
        expect(drift.value).toBe(settings === view ? 12 : 0);
        expect(aurora.value).toBe(1);
    }
});

it('casts long golden evening shadows, adds mist only at dawn and keeps moonlit paths visible', () => {
    const light = new Daylight(new THREE.Scene());
    const terrain = { ...land, fog: 12, dayCycleMinutes: 2 as const };
    const view = { seconds: 0, level: 2, reduced: true, skyVisible: true };
    light.illuminate(terrain, center, view);
    const noon = light.sun.position.clone().normalize();
    const noonFill = light.ambient.intensity;
    light.illuminate(terrain, center, { ...view, seconds: 30 });
    expect(light.sun.position.clone().normalize().y).toBeLessThan(noon.y / 3);
    expect(light.sun.color.r).toBeGreaterThan(light.sun.color.b * 2);
    expect(light.fog.density).toBeCloseTo(.012, 5);
    light.illuminate(terrain, center, { ...view, seconds: 90 });
    expect(light.fog.density).toBeGreaterThan(.016);
    light.illuminate({ ...terrain, fog: 0 }, center, { ...view, seconds: 90 });
    expect(light.fog.density).toBe(0);
    for (const world of [terrain, { ...land, night: true }]) {
        light.illuminate(world, center, { ...view, seconds: 60 });
        expect(light.sun.color.b).toBeGreaterThan(light.sun.color.r);
        expect(light.ambient.intensity).toBeGreaterThan(noonFill * .35);
        expect(light.ambient.intensity).toBeLessThan(noonFill * .55);
    }
});

it('restores warm pigment contrast near the reef at midnight without carrying the fill back onto land', () => {
    const light = new Daylight(new THREE.Scene());
    const water = new UnderwaterLight(new THREE.MeshLambertMaterial());
    function redFill(depth: number) {
        light.illuminate({ ...land, night: true }, center, { seconds: 0, level: 2, reduced: true, skyVisible: !depth });
        water.apply(light, { depth, level: 2, seconds: 0, clear: true });
        return light.ambient.intensity * (light.ambient.color.r + light.ambient.groundColor.r) / 2;
    }
    const air = redFill(0);
    const shallow = redFill(2.4);
    expect(shallow).toBeGreaterThan(air * 1.5);
    expect(redFill(12)).toBeLessThan(shallow);
    expect(redFill(0)).toBe(air);
});

it('clears each passing shower after six play seconds even on still skies, then rolls back in', () => {
    const light = new Daylight(new THREE.Scene());
    const terrain = { ...land, weather: 'Showers' } as const;
    const sky = light.atmosphere.material.uniforms;
    for (const quality of [{ level: 0, reduced: false }, { level: 2, reduced: true }, { level: 2, reduced: false }]) {
        for (const seconds of [0, 5.98, 6, 7, 14, 14, 19, 23, 24, 31, 0]) {
            light.illuminate(terrain, center, { ...quality, seconds, skyVisible: true });
            const phase = seconds % 24;
            expect(light.precipitation).toBe(phase < 6 ? 'Rain' : 'Clear');
            expect(sky.rainbow.value).toBe(phase >= 7 && phase <= 19 ? 1 : 0);
            if (phase < 5 || phase === 23) {
                expect(sky.storm.value).toBeGreaterThan(.5);
            }
        }
    }
    const view = { seconds: 9, level: 2, reduced: false, skyVisible: true };
    light.illuminate({ ...terrain, night: true }, center, view);
    expect(sky.rainbow.value).toBe(0);
    light.illuminate({ ...land, weather: 'Rain' }, center, view);
    expect(light.precipitation).toBe('Rain');
    expect(sky.rainbow.value).toBe(0);
});

it('reserves the meteor shower for selected nights and freezes it immediately on still skies', () => {
    const light = new Daylight(new THREE.Scene());
    const sky = light.atmosphere.material.uniforms;
    const view = { seconds: 5, level: 2, reduced: false, skyVisible: true };
    const terrain = { ...land, weather: 'Falling stars' } as const;
    light.illuminate(terrain, center, view);
    expect(sky.meteors.value).toBe(0);
    for (const settings of [{ ...view, reduced: true }, { ...view, level: 0 }, view]) {
        light.illuminate({ ...terrain, night: true }, center, settings);
        expect(sky.meteors.value).toBe(1);
        expect(sky.drift.value).toBe(settings === view ? 5 : 0);
        expect(light.precipitation).toBe('Clear');
    }
    light.illuminate({ ...land, night: true }, center, view);
    expect(sky.meteors.value).toBe(0);
});

it('blends sky and mist through both sides of Summer midnight without a flash or meteor shower', () => {
    const light = new Daylight(new THREE.Scene());
    const terrain = { ...land, season: 'Summer', weather: 'Falling stars', dayCycleMinutes: 2, fog: 12 } as const;
    const view = { seconds: 60, level: 2, reduced: false, skyVisible: true };
    light.illuminate(terrain, center, view);
    const sky = light.sky.clone();
    const fog = light.fog.clone();
    for (const seconds of [59.999, 60.001]) {
        light.illuminate(terrain, center, { ...view, seconds });
        expect(light.atmosphere.material.uniforms.meteors.value).toBe(0);
        expect.soft(light.fog.density).toBeCloseTo(fog.density, 5);
        for (const channel of ['r', 'g', 'b'] as const) {
            expect.soft(light.sky[channel]).toBeCloseTo(sky[channel], 3);
            expect.soft(light.fog.color[channel]).toBeCloseTo(fog.color[channel], 3);
        }
    }
});
