import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { CompanionRoutine } from '../../../../apps/fjordfall/src/play/companions/companion-routine.ts';
import { chooseCorner, outingMood } from '../../../../apps/fjordfall/src/play/companions/favourite-corner.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '4,0,0': 'Wood', '0,0,4': 'Water' } as const };
const world = { ...createWorld('lake'), sketch: createTrout(), terrain };
const home = createObject(world, 'bird', { x: 0.5, z: .5 });
const bond = { personality: 'Curious' as const };
it('looks for the highest perch, water or a nearby dry resting place', () => {
    expect(chooseCorner(world, home, 'Fly')).toEqual({ x: 4.5, z: .5 });
    expect(chooseCorner(world, home, 'Swim')).toEqual({ x: .5, z: 4.5 });
    const corner = chooseCorner(world, home, 'Ground')!;
    expect(Math.hypot(corner.x - home.x, corner.z - home.z)).toBeLessThan(4);
    expect(chooseCorner({ ...world, terrain: createTerrain('Blank world', 256, 1) }, home, 'Swim')).toBeUndefined();
});
it('rests at home in rain, except for the brave and couriers, and watches sunsets', () => {
    const rain = { ...terrain, weather: 'Rain' as const };
    expect(outingMood(rain, bond, 0)).toBe('Shelter');
    expect(outingMood(rain, { ...bond, personality: 'Brave' }, 0)).toBeUndefined();
    expect(outingMood(rain, { ...bond, post: 'friend' }, 0)).toBeUndefined();
    expect(outingMood({ ...terrain, dayCycleMinutes: 2 }, bond, 30)).toBe('Sunset');
    expect(outingMood(terrain, bond, 30)).toBeUndefined();
});

it('breaks off a walk at sunset, seeks home in rain and goes out again when clear', () => {
    const place = { x: 6, z: 0, ...bond };
    const routine = new CompanionRoutine(home, place);
    const rain = { ...terrain, weather: 'Rain' as const };
    expect(routine.destination(home, { ...terrain, dayCycleMinutes: 2 }, 1800)).toBeUndefined();
    expect(routine.watchingSunset).toBe(true);
    expect(routine.destination(place, rain)).toBe(home);
    expect(routine.destination(home, rain)).toBeUndefined();
    expect(routine.destination(home, terrain)).toBe(place);
});

it.each(['Swim', 'Fly', 'Ground'] as const)('visits the suggested %s corner, then goes home when forgotten', (movement) => {
    const local = { ...world, objects: [home] };
    const play = new SoloPlay(local);
    play.setCompanion({ home, here: true, travelling: false });
    const place = chooseCorner(local, home, movement)!;
    play.setRoutines(new Map([[home.id, { ...place, ...bond, movement }]]));
    function frame() {
        return play.advance(1 / 60, idleInput).poses.find((p) => p.id === home.id)!;
    }
    const trace = Array.from({ length: 270 }, frame);
    expect(trace.some((p) => Math.hypot(p.x - place.x, p.z - place.z) < .1)).toBe(true);
    play.setRoutines(new Map());
    expect(frame()).toMatchObject({ x: home.x, z: home.z });
});

it('matches showers and midnight sun on the sixty-tick sky clock', () => {
    const weather = { ...terrain, weather: 'Showers' as const };
    expect(outingMood(weather, bond, 5)).toBe('Shelter');
    expect(outingMood(weather, bond, 6)).toBeUndefined();
    expect(outingMood(weather, bond, 24)).toBe('Shelter');
    expect(outingMood({ ...terrain, dayCycleMinutes: 2, season: 'Summer' }, bond, 30)).toBeUndefined();
    expect(outingMood({ ...terrain, dayCycleMinutes: 2, night: true }, bond, 90)).toBe('Sunset');
});
it('prefers a resting spot near a lamp at night', () => {
    const lamp = { ...createObject(world, 'lamp', { x: home.x - 6, z: home.z }), abilities: { ...defaults, enabled: ['Light up' as const] } };
    const corner = chooseCorner({ ...world, terrain: { ...terrain, night: true }, objects: [home, lamp] }, home, 'Ground')!;
    expect(Math.hypot(corner.x - lamp.x, corner.z - lamp.z)).toBeLessThan(3);
});
it('prefers shade beside leaves on a dry day', () => {
    const shade = { ...terrain, edits: { '-5,1,0': 'Leaves' as const } };
    const corner = chooseCorner({ ...world, terrain: shade, objects: [home] }, home, 'Ground')!;
    expect(corner.x).toBeLessThan(-2);
});

it.each(['Bed', 'Metal', 'Window'])('prefers the %s by the lane to an empty patch', (name) => {
    const marker = { ...createObject(world, 'marker', { x: -4.5, z: .5 }), name, material: name === 'Metal' ? 'Metal' as const : 'Wood' as const };
    const local = { ...world, objects: [home, marker], terrain: { ...terrain, night: name === 'Window' } };
    const corner = chooseCorner(local, home, name === 'Metal' ? 'Fly' : 'Ground')!;
    expect(Math.hypot(corner.x - marker.x, corner.z - marker.z)).toBeLessThan(3);
});

it('a playful friend makes a bigger loop while a shy one stays close to its place', () => {
    function lap(personality: 'Playful' | 'Shy') {
        const spot = { x: 1, z: 2, personality };
        const trip = new CompanionRoutine(home, spot);
        const stops = [];
        let at = spot;
        for (let tick = 0; tick < 400; tick++) {
            const next = trip.destination(at, undefined, tick);
            if (next === home) {
                break;
            }
            if (next) {
                stops.push(Math.hypot(next.x - spot.x, next.z - spot.z));
                at = { ...next, personality };
            }
        }
        return Math.max(...stops);
    }
    expect(lap('Playful')).toBeGreaterThan(lap('Shy'));
    expect(lap('Shy')).toBeGreaterThan(0);
});

it('plays in rain and snow while a shy neighbour heads home', () => {
    for (const weather of ['Rain', 'Snow'] as const) {
        const day = { ...terrain, weather };
        const target = { x: 4, z: 0 };
        const here = { x: 2, z: 0 };
        const playful = new CompanionRoutine(home, { ...target, personality: 'Playful' });
        const shy = new CompanionRoutine(home, { ...target, personality: 'Shy' });
        expect(playful.destination(here, day)).toMatchObject(target);
        expect(shy.destination(here, day)).toBe(home);
        playful.paused = true;
        expect(playful.destination(here, day)).toBeUndefined();
    }
});
