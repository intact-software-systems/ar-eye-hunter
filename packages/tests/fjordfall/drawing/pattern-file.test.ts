import { expect, it } from 'vitest';

import { isFinishFile, readFinishFile } from '../../../../apps/fjordfall/src/materials/storage/finish-file.ts';
import { isPatternFile, readPatternFile } from '../../../../apps/fjordfall/src/materials/storage/pattern-file.ts';
const pattern = { tile: [1, 0, 16, 64, 4, 0, 3, 0, 1, 0, 56, 0, 3, 0, 1, 0], scale: 2, turns: 1, channel: 'Both' };
const entry = { format: 'fjordfall-pattern-v1', name: 'Aurora', pattern };
it('round trips a named pattern without any world, player or device information', async () => {
    const text = JSON.stringify(entry);
    expect(await readPatternFile({ size: text.length, text: async () => text })).toEqual(entry);
    expect(isPatternFile({ ...entry, world: {} })).toBe(false);
    expect(isPatternFile({ ...entry, name: '   ' })).toBe(false);
    expect(isPatternFile({ ...entry, format: 'other' })).toBe(false);
});
it('rejects invalid cells, turns, scale and material options before preview', () => {
    for (
        const change of [
            { tile: Array(16).fill(65) },
            { tile: [1, 2] },
            { tile: Array(16).fill(0) },
            { tile: Array(16).fill(-1) },
            { turns: 4 },
            { scale: 0 },
            { scale: 1.5 },
            { channel: 'code' },
            { script: 'text' }
        ]
    ) {
        expect(isPatternFile({ ...entry, pattern: { ...pattern, ...change } })).toBe(false);
    }
});
it('bounds file reads and handles invalid JSON or a lost file without changing the library', async () => {
    let read = false;
    expect(
        typeof await readPatternFile({
            size: 4097,
            text: async () => {
                read = true;
                return '';
            }
        })
    ).toBe('string');
    expect(read).toBe(false);
    expect(typeof await readPatternFile({ size: 1, text: async () => '{' })).toBe('string');
    expect(
        typeof await readPatternFile({
            size: 1,
            text: async () => {
                throw Error();
            }
        })
    ).toBe('string');
});

it('accepts standalone finishes, rejects other files, missing fields and invalid effects before preview', async () => {
    const file = { format: 'fjordfall-finish-v1', name: 'Moonlight', effect: 'Lights', properties: { transparency: 0, gloss: 100, reflection: 40 } };
    const text = JSON.stringify(file);
    expect(await readFinishFile({ size: text.length, text: async () => text })).toEqual(file);
    expect(isFinishFile({ ...file, effect: 'None' })).toBe(true);
    for (
        const change of [{ format: 'fjordfall-pattern-v1' }, { name: ' ' }, { world: {} }, { effect: 'Ice' }, { properties: { gloss: 50 } }, {
            properties: { ...file.properties, reflection: -1 }
        }]
    ) {
        expect(isFinishFile({ ...file, ...change })).toBe(false);
    }
    expect(isFinishFile(entry)).toBe(false);
    expect(isPatternFile(file)).toBe(false);
    expect(typeof await readFinishFile({ size: 4097, text: async () => text })).toBe('string');
});
