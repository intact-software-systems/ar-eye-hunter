import { expect, it } from 'vitest';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';

import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { FILE_LIMIT, readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

function decode(text: string, slotId?: string) {
    return readWorldFile(new File([text], 'test.json'), slotId);
}
const empty = createWorld('world');
const world = { ...empty, sketch: { ...empty.sketch, grid: Array(4096).fill(1) } };
const tower = createObject(world, 'tower', { x: 0, z: 0 });
const document = { ...empty, objects: [tower] };
it('transfers editable data, rejects unknown capabilities, keys, targets and versions', async () => {
    expect((await decode(JSON.stringify(document))).right).toEqual(document);
    for (
        const patch of [{ version: 2 }, { script: 'arbitrary' }, {
            objects: [{ ...tower, rules: [{ id: 'r', trigger: 'Interact', actions: [{ kind: 'Drive', target: 'missing' }] }] }]
        }, { objects: [{ ...tower, sketch: { ...tower.sketch, overrides: { 65536: 1 } } }] }]
    ) {
        expect((await decode(JSON.stringify({ ...document, ...patch }))).left).toBeTruthy();
    }
    expect((await decode('{')).left).toBeTruthy();
});
it('checks rotated bounds, overlap and the spawn pad', () => {
    const other = { ...tower, id: 'other', z: -8 };
    expect(validateWorld({ ...document, objects: [tower, other] })).toContain('Place entirely on the banks or bridge.');
    expect(validateWorld({ ...document, objects: [tower, { ...other, turns: 1 }] })).toEqual([]);
    expect(validateWorld({ ...document, objects: [tower, { ...other, z: 0 }] })).toContain('Objects cannot overlap.');
    expect(validateWorld({ ...document, objects: [{ ...other, z: 10 }] })).toContain('Players start here. Choose another spot.');
});
it('accepts one self-anchored group and rejects orphaned or cyclic anchors', async () => {
    const anchor = { ...tower, group: tower.id };
    const member = { ...anchor, id: 'wing', x: 8 };
    const grouped = { ...document, objects: [anchor, member] };
    expect((await decode(JSON.stringify(grouped))).right).toEqual(grouped);
    expect(validateWorld({ ...document, objects: [anchor] })[0]).toMatch(/group/i);
    expect(validateWorld({ ...document, objects: [tower, member] })[0]).toMatch(/group/i);
    expect(validateWorld({ ...document, objects: [{ ...anchor, group: member.id }, member] })[0]).toMatch(/group/i);
});

it('refuses fragmented geometry before rendering', () => {
    const grid = world.sketch.grid.map((_, i) => (i + Math.floor(i / 64)) % 2);
    const sketch = { ...world.sketch, grid, depth: 16 };
    expect(validateWorld({ ...empty, sketch, objects: [{ ...tower, sketch }] })).toContain('Too many exposed faces. Fill gaps or reduce depth.');
});

it('applies the file budget with the new slot ID before transfer', async () => {
    const hidden: Record<number, number> = {};
    for (let i = 4096; i < 65536; i++) {
        hidden[i] = 1;
    }
    const objects = Array.from({ length: 7 }, (_, i) => ({ ...tower, id: String(i), z: i, sketch: { ...tower.sketch, depth: 1, overrides: { ...hidden } } }));
    const transfer = { ...empty, id: 'w', objects };
    let bytes = JSON.stringify(transfer).length;
    for (let i = 65535; bytes > FILE_LIMIT; i--) {
        delete objects[6].sketch.overrides[i];
        bytes -= String(i).length + 5;
    }
    const file = JSON.stringify(transfer);
    expect((await decode(file)).right).toBeDefined();
    expect((await decode(file, 'a'.repeat(36))).left).toContain('4 MiB');
});

it('accepts stacked creations at the exact top and preserves height at play and transfer', async () => {
    const upper = { ...tower, id: 'upper', height: 6.4 };
    const stack = { ...document, objects: [tower, upper] };
    expect(validateWorld(stack)).toEqual([]);
    expect((await decode(JSON.stringify(stack))).right).toEqual(stack);
    expect(new PlayObject(upper).elevation).toBe(6.4);
    expect(validateWorld({ ...stack, objects: [tower, { ...upper, height: 6.39 }] })).toContain('Objects cannot overlap.');
    for (const height of [-1, 65]) {
        expect(validateWorld({ ...stack, objects: [{ ...tower, height }] })).not.toEqual([]);
    }
});
it('accepts implicit Timber on water and still honors an explicit non-floating material', () => {
    const boat = { ...tower, sketch: { ...tower.sketch, grid: tower.sketch.grid.map(() => 17) }, x: 10, z: -14 };
    expect(new PlayObject(boat).material).toBe('Wood');
    expect(validateWorld({ ...document, objects: [boat] })).toEqual([]);
    expect(validateWorld({ ...document, objects: [{ ...boat, material: 'Metal' }] })).toContain('Place entirely on the banks or bridge.');
});

it('allows a wood creation to float within cove limits', () => {
    const boat = { ...tower, material: 'Wood' as const, x: 9, z: -14 };
    expect(validateWorld({ ...document, objects: [boat] })).toEqual([]);
    expect(validateWorld({ ...document, objects: [{ ...boat, x: 18 }] })).not.toEqual([]);
});
