import * as THREE from 'three';

import type { Terrain } from '../../terrain/landscapes.ts';
import { createNorthernSky } from './create-northern-sky.ts';
import { setFixedSun, setSunlight } from './sunlight.ts';

interface SkyView {
    readonly seconds: number;
    readonly level: number;
    readonly reduced: boolean;
    readonly skyVisible: boolean;
}

const noon = new THREE.Color(0x98c6e5);
const overcast = new THREE.Color(0x8697ac);
const midnight = new THREE.Color(0x172437);
const evening = new THREE.Color(0xf6a16d);
const morning = new THREE.Color(0xe7b4c6);
const haze = new THREE.Color(0xb2cee5);
const rose = new THREE.Color(0xffd9e8);
const peach = new THREE.Color(0xffb370);
const pearl = new THREE.Color(0xffeada);
const silver = new THREE.Color(0xc4dcff);

export const showerPeriod = 24;

export function hasMidnightSun(terrain: Terrain) {
    return terrain.season === 'Summer' && !!terrain.dayCycleMinutes;
}

export function computePrecipitation(weather: Terrain['weather'], seconds: number): 'Clear' | 'Rain' | 'Snow' {
    const rain = weather === 'Rain' || (weather === 'Showers' && seconds % showerPeriod < 6);
    return rain ? 'Rain' : weather === 'Snow' ? 'Snow' : 'Clear';
}

export class Daylight {
    private readonly horizon = new THREE.Color();
    night = false;
    precipitation: ReturnType<typeof computePrecipitation> = 'Clear';
    readonly sun = new THREE.DirectionalLight(0xffe1b2, 2.86);
    readonly ambient = new THREE.HemisphereLight(0xddeaff, 0xbca2a0, 1.93);
    readonly sky = new THREE.Color(0xffdec1);
    readonly fog = new THREE.FogExp2(0xb2cee5, .012);
    readonly atmosphere = createNorthernSky(this.sky, this.fog.color);
    constructor(scene: THREE.Scene) {
        this.sun.position.set(8, 7, 5);
        scene.add(this.sun, this.sun.target, this.ambient, this.atmosphere);
        scene.background = this.sky;
        scene.fog = this.fog;
    }
    illuminate(terrain: Terrain | undefined, center: THREE.Vector3, time: SkyView) {
        const phase = time.seconds % showerPeriod;
        const showers = terrain?.weather === 'Showers';
        const storm = showers
            ? 1 - THREE.MathUtils.smoothstep(phase, 4, 7) + THREE.MathUtils.smoothstep(phase, 20, showerPeriod)
            : 0;
        this.precipitation = computePrecipitation(terrain?.weather ?? 'Clear', time.seconds);
        const day = this.lightTerrain(terrain, center, time);
        const drift = time.reduced || !time.level ? 0 : time.seconds;
        setSunlight(this, day, time.level);
        this.lightSeason(terrain, day, drift);
        this.atmosphere.visible = !!terrain && time.skyVisible;
        const sky = this.atmosphere.material.uniforms;
        sky.clearSky.value = !!terrain && (showers || this.precipitation === 'Clear');
        sky.storm.value = storm;
        sky.rainbow.value = showers
            ? THREE.MathUtils.smoothstep(day, .55, .9) *
                THREE.MathUtils.smoothstep(phase, 6, 7) * (1 - THREE.MathUtils.smoothstep(phase, 19, 21))
            : 0;
        sky.aurora.value = sky.clearSky.value ? (1 - storm) * (1 - THREE.MathUtils.smoothstep(day, 0, .5)) : 0;
        sky.meteors.value = terrain?.weather === 'Falling stars' ? sky.aurora.value : 0;
        const twilight = 4 * day * (1 - day);
        sky.twilight.value = sky.clearSky.value ? twilight : 0;
        sky.drift.value = drift;
        sky.detail.value = time.level > 0;
        sky.sunward.value.copy(this.sun.position).sub(center).normalize();

        this.sun.intensity *= 1 - .32 * storm;
    }
    private lightSeason(terrain: Terrain | undefined, day: number, drift: number) {
        switch (terrain?.season) {
            case 'Spring':
                this.fog.color.lerp(rose, .84 * day);
                break;
            case 'Summer':
                this.fog.color.lerp(peach, .9 * day);
                this.sun.color.lerp(peach, .72 * day);
                if (!terrain.dayCycleMinutes && day) {
                    this.sun.position.set(10, 9, -46).add(this.sun.target.position);
                }
                break;
            case 'Autumn':
                this.fog.density *= 1 + (.55 + .15 * Math.sin(drift * .23)) * day;
                this.fog.color.lerp(pearl, .83 * day);
                break;
            case 'Winter':
                this.sun.color.lerp(silver, .58 * day);
                this.fog.color.lerp(silver, day);
                break;
        }
    }

    private lightTerrain(terrain: Terrain | undefined, center: THREE.Vector3, time: SkyView) {
        const { sun, sky, fog } = this;
        const clear = terrain?.weather !== 'Rain' && terrain?.weather !== 'Snow';
        sun.target.position.copy(center);
        fog.density = (terrain ? terrain.fog / 1000 : .012) * [1.45, 1.15, 1, .9][time.level];
        if (!terrain?.dayCycleMinutes) {
            const night = terrain?.night;
            this.night = !!night;
            setFixedSun(sun);
            if (!terrain) {
                sky.setHex(0xffdec1);
            }
            else {
                sky.copy(night ? midnight : clear ? noon : overcast);
            }
            fog.color.copy(night ? midnight : haze);
            return night ? 0 : 1;
        }
        // Noon starts the orbit. Keep the light above ground as the moon takes over.
        const phase = (time.seconds / (60 * terrain.dayCycleMinutes) + (terrain.night ? .5 : 0)) % 1;
        const angle = phase * Math.PI * 2;
        const height = Math.cos(angle), sweep = Math.sin(angle);
        const summer = hasMidnightSun(terrain);
        const day = summer ? .64 + .36 * (height + 1) / 2 : THREE.MathUtils.smoothstep(height, -.55, .55);
        this.night = day < .5;
        const twilight = 4 * day * (1 - day);
        // Summer twilight lasts through midnight, so dawn must fade in across the turn.
        const dawn = THREE.MathUtils.smoothstep(-sweep, -.6, .6);
        this.horizon.copy(evening).lerp(morning, dawn);
        sky.copy(midnight).lerp(clear ? noon : overcast, day).lerp(
            this.horizon,
            twilight * (clear ? 1 : .4)
        );
        fog.color.copy(midnight).lerp(haze, day).lerp(sky, twilight);
        if (time.level >= 2) {
            fog.density *= 1 + .85 * twilight * dawn;
        }
        sun.position.set(
            40 * height + 25 * sweep,
            8 + 27 * (summer ? (height + 1) / 2 : height * height),
            25 * height - 40 * sweep
        ).add(center);
        return day;
    }
}
