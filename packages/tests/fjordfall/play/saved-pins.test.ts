import { expect, it } from 'vitest';
import { editPins, readPins } from '../../../../apps/fjordfall/src/play/map-pins.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
const world = createWorld('home');
const jetty = { id: 'one', name: 'Jetty', x: 2.5, z: -31 };
const saved = [jetty];
it('stores a named point without retaining a live object link or changing the source', () => {
    const input = { ...jetty, name: '  Jetty  ', object: 'boat' };
    expect(editPins([], { save: input })).toEqual(saved);
    expect(input.name).toBe('  Jetty  ');
    expect(editPins(saved, { remove: 'one' })).toEqual([]);
    expect(saved).toEqual([jetty]);
});
it('prevents ambiguous duplicate names and accidental replacement', () => {
    expect(editPins(saved, { save: { ...jetty, id: 'two', name: 'jetty' } })).toMatch(/name/i);
    expect(editPins(saved, { save: { ...jetty, name: 'New jetty' } })).toMatch(/already/i);
    expect(editPins(saved, { save: { ...jetty, name: '   ' } })).toMatch(/name/i);
    expect(editPins(saved, { remove: 'two' })).toMatch(/missing/i);
});
it('rejects malformed saved pins and coordinates that are outside the current landscape', () => {
    expect(readPins(world, undefined)).toEqual([]);
    expect(readPins(world, saved)).toEqual(saved);
    for (const invalid of [42, [null], [{ ...jetty, x: NaN }], [{ ...jetty, z: 19 }], [{ ...jetty, name: '' }], [{ ...jetty, x: 19 }], [jetty, jetty]]) {
        expect(() => readPins(world, invalid)).toThrow();
    }
    const large = { ...world, terrain: createTerrain('Blank world', 2000, 1) };
    const edge = { ...jetty, x: 999.5 };
    expect(readPins(large, [edge])).toEqual([edge]);
    expect(() => readPins(large, [{ ...edge, z: 1000 }])).toThrow();
});
it('bounds the number of pins per world', () => {
    const full = Array.from({ length: 32 }, (_, i) => ({ ...jetty, name: 'Spot ' + i, id: String(i) }));
    expect(editPins(full, { save: jetty })).toMatch(/32/);
    expect(editPins(full, { remove: '0' })).toHaveLength(31);
});
