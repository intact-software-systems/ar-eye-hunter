import { expect, it } from 'vitest';

import { computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

async function openStudio() {
    let next = 0;
    const nextId = () => String(++next);
    const slots = new Map<string, WorldSlot>();
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (id) => slots.get(id),
            set: async (id, slot) => {
                slots.set(id, slot);
            },
            getAll: async () => [...slots.values()],
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.start();
    studio.paint({ ...studio.sketch, grid: studio.sketch.grid.map((_, index) => Number(index === 0)) });
    return studio;
}
it('consumes a new sketch exactly once even after preview depth edits', async () => {
    const studio = await openStudio();
    studio.beginPlacement('new');
    const pending = studio.snapshot().pending!;
    studio.preview({ ...pending, sketch: { ...pending.sketch, depth: 2 } });
    studio.place();
    expect(computeVolume(studio.snapshot().world.sketch).count).toBe(0);
    expect(computeVolume(studio.sketch).count).toBe(2);
    studio.history(false);
    expect(computeVolume(studio.sketch).count).toBe(6);
    await studio.dispose();
});
it('rejects overlap, sculpts a duplicate independently and restores external links on undo', async () => {
    const studio = await openStudio();
    studio.beginPlacement('new');
    studio.place();
    const original = studio.selection!;
    studio.beginPlacement('copy');
    studio.placeAt({ x: original.x, z: original.z });
    studio.place();
    expect(studio.snapshot().world.objects).toHaveLength(1);
    studio.placeAt({ x: 3, z: 3 });
    studio.place();
    const copy = studio.selection!;
    studio.tool('Remove');
    studio.sculpt({ id: copy.id, block: 0, face: 5 });
    expect(computeVolume(studio.sketch).count).toBe(5);
    expect(computeVolume(original.sketch).count).toBe(6);
    studio.update({ ...studio.selection!, rules: [{ id: 'trigger', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: original.id }] }] });
    studio.select(original.id);
    studio.remove();
    expect(studio.snapshot().world.objects[0].rules).toHaveLength(0);
    studio.history(false);
    expect(studio.snapshot().world.objects[1].rules[0].actions[0].target).toBe(original.id);
    await studio.dispose();
});
it('never replaces the open world after a malformed import', async () => {
    const studio = await openStudio();
    await studio.save();
    const before = studio.snapshot().world;
    await studio.import(new File(['{}'], 'corrupt.json'));
    expect(studio.snapshot().world).toEqual(before);
    expect(studio.snapshot().notice).toContain('Invalid world');
    await studio.dispose();
});

it('keeps the last safe preview when expanding hidden edits exceeds the face budget', async () => {
    const studio = await openStudio();
    const overrides: Record<number, number> = {};
    for (let i = 0; i < 65536; i++) {
        if ((i + Math.floor(i / 64) + Math.floor(i / 4096)) % 2) {
            overrides[i] = 1;
        }
    }
    studio.paint({ ...studio.sketch, depth: 1, overrides });
    studio.beginPlacement('new');
    const pending = studio.snapshot().pending!;
    studio.preview({ ...pending, sketch: { ...pending.sketch, depth: 16 } });
    expect(studio.snapshot().pending?.sketch.depth).toBe(1);
    expect(studio.snapshot().notice).toContain('exposed faces');
    await studio.dispose();
});

it('ignores a delayed file read after another world opens', async () => {
    const studio = await openStudio();
    await studio.save();
    const before = studio.snapshot().world;
    const read = Promise.withResolvers<string>();
    const slow = new File([], 'slow.json');
    slow.text = () => read.promise;
    const pending = studio.import(slow);
    await studio.newWorld();
    const recent = studio.snapshot().world;
    read.resolve(JSON.stringify(before));
    await pending;
    expect(studio.snapshot().world).toBe(recent);
    await studio.dispose();
});
