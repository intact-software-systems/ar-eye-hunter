import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { repeatCreations, type RepeatStroke } from '../../../../apps/fjordfall/src/world/repeat/repeat-creations.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const base = { ...createWorld('home'), sketch: createTrout() };
const fish = createObject(base, 'fish', { x: 0, z: 7 });
const world = { ...base, objects: [fish] };
const points = [{ x: -10, z: 0 }, { x: -5, z: 0 }, { x: -5, z: 5 }];
function draw(stroke: Partial<RepeatStroke> = {}, source = world) {
    let seq = 0;
    return repeatCreations(source, { source: fish.id, mode: 'Paint', points, spacing: 5, seed: 3, radius: 9, count: 5, ...stroke }, () => 'copy' + (++seq));
}
it('paints equal distances through a corner independent of event density', () => {
    const result = draw();
    expect(result.issue).toBe('');
    expect(result.copies.map(({ x, z }) => ({ x, z }))).toEqual(points);
    expect(draw({ points: [points[0], { x: -8, z: 0 }, ...points.slice(1)] })).toEqual(result);
    expect(world.objects).toEqual([fish]);
});
it('repeats between endpoints, skipping blocked and spawn slots without shifting later copies', () => {
    const result = draw({ mode: 'Line', points: [{ x: -10, z: 10 }, { x: -5, z: 3 }, { x: 10, z: 10 }] });
    expect(result.copies.map((o) => o.x)).toEqual([-10, -5, 5, 10]);
    expect(result.skipped).toBe(1);
    expect(result.issue).toBe('');
    expect(draw({ points: [fish] }).issue).toMatch(/overlap/);
});
it('scatters a reproducible set with minimum spacing and respects the requested count', () => {
    const stroke = { mode: 'Scatter' as const, points: [{ x: 0, z: 3 }], spacing: 3 };
    const result = draw(stroke);
    expect(draw(stroke)).toEqual(result);
    expect(draw({ ...stroke, seed: 4 })).not.toEqual(result);
    expect(result.copies).toHaveLength(5);
    for (const a of result.copies) {
        expect(Math.hypot(a.x, a.z - 3)).toBeLessThanOrEqual(9);
        for (const b of result.copies) {
            if (b !== a) {
                expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(3);
            }
        }
    }
    expect(validateWorld({ ...world, objects: [fish, ...result.copies] })).toEqual([]);
});
it('copies whole groups with separate anchors and local targets for each stamp', () => {
    const anchor = { ...fish, group: fish.id };
    const bell = {
        ...anchor,
        id: 'bell',
        z: 5,
        rules: [{ id: 'ring', trigger: 'Interact' as const, actions: [{ kind: 'Toggle open' as const, target: anchor.id }] }]
    };
    const source = { ...world, objects: [anchor, bell] };
    const result = draw({ source: bell.id, points: points.slice(0, 2) }, source);
    expect(result.copies).toHaveLength(4);
    for (const i of [0, 2]) {
        const [a, b] = result.copies.slice(i);
        expect(a.group).toBe(a.id);
        expect(b.group).toBe(a.id);
        expect(b.rules[0].actions[0].target).toBe(a.id);
        expect(b.z).toBe(a.z - 2);
    }
    expect(validateWorld({ ...world, objects: [anchor, bell, ...result.copies] })).toEqual([]);
});
it('rejects invalid strokes and bounds crowded requests', () => {
    expect(draw({ spacing: 0 }).issue).toMatch(/spacing/i);
    expect(draw({ points: [] }).copies).toHaveLength(0);
    expect(draw({ source: 'missing' }).issue).toMatch(/select/i);
    expect(draw({}, { ...world, objects: Array.from({ length: 64 }, (_, i) => i ? { ...fish, id: 'item' + i } : fish) }).issue).toMatch(/64/);
});

it('moves swim waypoints with each copy and preserves depth', () => {
    const map = { relief: Array<number>(4096).fill(1), biomes: Array<number>(4096).fill(0), blend: 100 };
    const terrain = {
        ...createTerrain('Blank world', 256, 715),
        generation: { mountains: 50, water: 50, islands: 50, vegetation: 0, climate: 'Mild' as const, map }
    };
    const swim = { mode: 'Follow path' as const, personality: 'Curious' as const, radius: 6, route: [{ x: 26, z: -28, depth: .5 }] };
    const source = { ...fish, x: 24, z: -28, solid: false, swim };
    const result = draw({ points: [{ x: 34, z: -28 }] }, { ...world, terrain, objects: [source] });
    expect(result.issue).toBe('');
    expect(result.copies[0].swim?.route).toEqual([{ x: 36, z: -28, depth: .5 }]);
});
it('takes only coordinates from a location and rejects invalid scatter inputs', () => {
    expect(draw({ points: [{ ...fish, x: 8 }] }).copies[0].id).not.toBe(fish.id);
    expect(draw({ mode: 'Scatter', count: Infinity }).issue).toMatch(/count/i);
    expect(draw({ mode: 'Scatter', radius: -1 }).issue).toMatch(/radius/i);
    expect(draw({ points: [{ x: NaN, z: 5 }] }).issue).toMatch(/point/i);
});
