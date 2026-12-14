import { expect, it } from 'vitest';
import { isTemplateFile, readTemplateFile } from '../../../../apps/fjordfall/src/terrain/template-file.ts';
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
