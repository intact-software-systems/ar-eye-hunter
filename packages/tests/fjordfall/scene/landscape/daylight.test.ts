import * as THREE from 'three';
import { expect, it } from 'vitest';
import { Daylight } from '../../../../../apps/fjordfall/src/scene/landscape/daylight.ts';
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
