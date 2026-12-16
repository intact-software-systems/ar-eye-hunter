import { expect, it } from 'vitest';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { isTemplateFile, readTemplateFile } from '../../../../apps/fjordfall/src/terrain/template-file.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const layer = Array<number>(4096).fill(2);
const generation = { mountains: 50, water: 80, islands: 35, vegetation: 45, climate: 'Polar', map: { relief: layer, biomes: layer, blend: 55 } };
const file = { format: 'fjordfall-template-v1', name: 'Snowy bay', landscape: 'Fjordfall', seed: 5, size: 512, weather: 'Snow', night: true, generation };
it('accepts a full map without allowing object or edit data in a reusable design', async () => {
    const data = JSON.stringify(file);
    expect(await readTemplateFile({ size: data.length, text: async () => data })).toEqual(file);
    for (
        const invalid of [{ edits: {} }, { objects: [] }, { seed: -1 }, { name: ' ' }, { size: 999 }, { format: 'world' }, { generation: undefined }, {
            generation: { ...generation, map: { ...generation.map, blend: -1 } }
        }]
    ) {
        expect(isTemplateFile({ ...file, ...invalid })).toBe(false);
    }
});
it('checks the 24 KiB template limit before parsing', async () => {
    expect(await readTemplateFile({ size: 24577, text: async () => JSON.stringify(file) })).toBe('Files must fit in 24 KiB.');
});

it('accepts only supported day lengths in portable worlds and reusable designs', () => {
    const terrain = createTerrain('Archipelago', 256, 715);
    for (const dayCycleMinutes of [2, 10, 30, 1, -1, 0, 2.5, 90, '10', null]) {
        const allowed = [2, 10, 30].some((n) => n === dayCycleMinutes);
        const world = { ...createWorld('cycle'), terrain: { ...terrain, dayCycleMinutes } };
        expect(validateWorld(JSON.parse(JSON.stringify(world))).length === 0).toBe(allowed);
        expect(isTemplateFile({ ...file, dayCycleMinutes })).toBe(allowed);
    }
});

it('keeps world and reusable design weather choices in sync and rejects unknown skies', () => {
    const terrain = createTerrain('Archipelago', 256, 715);
    for (const weather of ['Clear', 'Snow', 'Rain', 'Showers', 'Falling stars', 'Hail']) {
        const allowed = weather !== 'Hail';
        const world = { ...createWorld('weather'), terrain: { ...terrain, weather } };
        expect(validateWorld(JSON.parse(JSON.stringify(world))).length === 0).toBe(allowed);
        expect(isTemplateFile({ ...file, weather })).toBe(allowed);
    }
});

it('allows seasonal worlds and templates with skating opt-in only in winter', () => {
    const terrain = createTerrain('Fjordfall', 256, 2);
    for (
        const [settings, allowed] of [
            [{}, true],
            [{ season: 'Spring' }, true],
            [{ season: 'Summer' }, true],
            [{ season: 'Autumn' }, true],
            [{ season: 'Winter' }, true],
            [{ season: 'Winter', iceWalking: true }, true],
            [{ season: 'Winter', iceWalking: false }, true],
            [{ season: 'Winter', iceWalking: 'yes' }, false],
            [{ season: 'Summer', iceWalking: true }, false],
            [{ iceWalking: true }, false],
            [{ season: 'Monsoon' }, false]
        ] as const
    ) {
        const world = { ...createWorld('season'), terrain: { ...terrain, ...settings } };
        expect(validateWorld(JSON.parse(JSON.stringify(world))).length === 0).toBe(allowed);
        expect(isTemplateFile({ ...file, ...settings })).toBe(allowed);
    }
});
