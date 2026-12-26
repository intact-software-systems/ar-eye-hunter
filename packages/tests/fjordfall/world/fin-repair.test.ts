import {
    expect,
    it,
    vi
} from 'vitest';

import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    remapPull,
    sculptStroke,
    type BlockStroke
} from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { editProjection, projectBlocks } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import type { LibraryVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

const openVersions = vi.hoisted(() => vi.fn());
vi.mock('@shared-web/browser/rallar.ts', () => ({ rallar: { data: { open: openVersions } } }));

const heading = { version: 1, heading: 'Right' } as const;
function design(face: number) {
    return { ...heading, fin: { asset: 'striped-fin', revision: '1', face, flip: true, tint: 0x332211 } };
}
const tail = {
    id: 'tail',
    name: 'Tail',
    blocks: [2],
    locked: true,
    hidden: false,
    pivot: 2,
    axis: 'z',
    travel: 3,
    light: '#ffffff',
    ability: 'Automatic',
    clip: createClip('Spin', 'z', 3)
} as const;

async function openStudio(face: number, depth = 1) {
    let id = 0;
    const nextId = () => String(++id);
    const slots = new Map<string, WorldSlot>();
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (key) => slots.get(key),
            set: async (key, value) => {
                slots.set(key, value);
            },
            getAll: async () => [...slots.values()],
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    const grid = studio.sketch.grid.map((_, i) => i === 1 || i === 2 ? 3 : 0);
    studio.paint({ ...studio.sketch, depth, grid });
    studio.create();
    expect(studio.update({ ...studio.selection!, swimDesign: design(face) })).toBe(true);
    return studio;
}

it('stages a buried hinge without changing history, rejects buried choices and keeps the heading on removal', async () => {
    const studio = await openStudio(6);
    const before = studio.selection!;
    const covered = { ...before.sketch, overrides: { 0: 2 } };
    studio.paint(covered);
    expect(studio.snapshot().revision).toBeDefined();
    await studio.resolveRevision('update');
    await studio.resolveRevision('update', { fin: 6 });
    expect(studio.selection).toBe(before);
    await studio.resolveRevision('cancel');
    expect(studio.selection).toBe(before);
    studio.paint(covered);
    await studio.resolveRevision('update', { fin: 'remove' });
    expect(studio.selection).toEqual({ ...before, sketch: covered, swimDesign: heading });
    studio.history(false);
    expect(studio.selection).toEqual(before);
    studio.history(true);
    expect(studio.selection?.swimDesign).toEqual(heading);
    await studio.dispose();
});

it('keeps a locked animation through a carve and validates the replacement face against the new shape', async () => {
    const studio = await openStudio(6);
    studio.update({ ...studio.selection!, parts: [tail] });
    const before = studio.selection!;
    studio.paint({ ...before.sketch, overrides: { 2: 0 } });
    expect(studio.snapshot().revision).toBeUndefined();
    expect(studio.snapshot().notice).toMatch(/unlock/i);
    const sketch = sculptStroke(before.sketch, { tool: 'Remove', shape: 'Carve', hits: [{ block: 1, face: 5 }], strength: 1, mirror: 'Off', ink: 2, size: 1 });
    if (typeof sketch === 'string') {
        throw Error(sketch);
    }
    studio.paint(sketch);
    await studio.resolveRevision('update', { fin: 6 });
    expect(studio.selection).toBe(before);
    await studio.resolveRevision('update', { fin: 12 });
    expect(studio.selection).toEqual({ ...before, sketch, swimDesign: design(12) });
    studio.history(false);
    expect(studio.selection).toEqual(before);
    await studio.dispose();
});

it.each([4, 5])('keeps the painted hinge at end %i as layers grow', async (side) => {
    const studio = await openStudio(6 + side);
    studio.paint({ ...studio.sketch, faceInks: { [6 + side]: 7 } });
    studio.mode('Draw');
    const drawing = composeDrawing([{ ...drawingLayer('boot', 1), depth: 4, grid: studio.sketch.grid }]);
    studio.paint(drawing);
    studio.create();
    await studio.resolveRevision('update');
    const address = (side === 4 ? 1 : 3 * AREA + 1) * 6 + side;
    expect(studio.selection?.swimDesign).toEqual(design(address));
    expect(studio.sketch.faceInks).toEqual({ [address]: 7 });
    expect(studio.snapshot().draftSource).toEqual(drawing);
    await studio.dispose();
});

it('shifts the hinge with the original slice for a negative projection raise and mirrored pull', async () => {
    const studio = await openStudio(6);
    const item = studio.selection!;
    const raised = editProjection(item, projectBlocks(item).Front, { action: 'Raise', points: [1], ink: 1 });
    if (typeof raised === 'string') {
        throw Error(raised);
    }
    expect(studio.reshape(raised)).toBe(true);
    expect(studio.selection?.swimDesign).toEqual(design((AREA + 1) * 6));
    studio.history(false);
    const stroke: BlockStroke = { tool: 'Add', shape: 'Pull', hits: [{ block: 1, face: 4 }], strength: 2, mirror: 'Depth', ink: 2, size: 1 };
    const sketch = sculptStroke(item.sketch, stroke);
    if (typeof sketch === 'string') {
        throw Error(sketch);
    }
    studio.reshape(remapPull(item, sketch, stroke));
    expect(studio.selection?.swimDesign).toEqual(design((2 * AREA + 1) * 6));
    await studio.dispose();
});

function captureOriginals() {
    const entries = new Map<string, LibraryVersion>();
    openVersions.mockResolvedValue({
        getEntries: async () => [...entries],
        set: async (id: string, entry: LibraryVersion) => entries.set(id, entry),
        close: async () => true
    });
    return entries;
}

it('keeps the original until an explicit valid repair is copied and archives its untouched design', async () => {
    const entries = captureOriginals();
    const studio = await openStudio(6);
    const before = studio.selection!;
    studio.mode('Draw');
    studio.paint({ ...studio.sketch, grid: studio.sketch.grid.map((ink, i) => i === 1 ? 0 : ink) });
    studio.create();
    await studio.resolveRevision('copy');
    await studio.resolveRevision('copy', { fin: 6 });
    expect(entries.size).toBe(0);
    expect(studio.snapshot().draft).toBe(before);
    await studio.resolveRevision('copy', { fin: 13 });
    expect([...entries.values()]).toMatchObject([{ world: { objects: [before] } }]);
    expect(studio.selection?.swimDesign).toEqual(design(13));
    expect(studio.selection?.id).not.toBe(before.id);
    await studio.dispose();
});

it('lets the player reattach the fin instead of removing it after a failed copy', async () => {
    const studio = await openStudio(6);
    const before = studio.selection!;
    const sketch = { ...before.sketch, overrides: { 1: 0 } };
    studio.paint(sketch);
    openVersions.mockRejectedValueOnce(new DOMException('Storage full', 'QuotaExceededError'));

    const copying = studio.resolveRevision('copy', { fin: 'remove' });
    expect.soft(studio.snapshot().revision).toMatchObject({ saving: true, needsFin: true });
    await copying;
    expect(studio.snapshot().notice).toMatch(/storage/i);
    expect.soft(studio.snapshot().revision).toMatchObject({ saving: false, needsFin: true });
    expect(studio.selection).toBe(before);

    await studio.resolveRevision('update', { fin: 12 });
    expect(studio.selection).toEqual({ ...before, sketch, swimDesign: design(12) });
    await studio.dispose();
});

it('asks before cutting away an interior slice even if a different block now occupies the same address', async () => {
    const studio = await openStudio((AREA + 1) * 6, 3);
    const before = studio.selection!;
    studio.beginPlacement('new');
    const pending = studio.snapshot().pending;
    studio.depth(2);
    expect(studio.snapshot().pending).toBe(pending);
    expect(studio.snapshot().draft).toBe(before);
    expect(studio.snapshot().revision).toBeDefined();
    await studio.resolveRevision('update', { fin: 6 });
    expect(studio.snapshot().pending?.swimDesign).toEqual(design(6));
    expect(studio.snapshot().draft?.sketch.depth).toBe(2);
    studio.cancelPlacement();
    studio.history(false);
    expect(studio.selection).toEqual(before);
    await studio.dispose();
});

it('protects a pending preview when reset would bury a hinge', async () => {
    const studio = await openStudio(6);
    studio.paint({ ...studio.sketch, grid: studio.sketch.grid.map((ink, i) => i === 0 ? 7 : ink), overrides: { 0: 0 } });
    studio.beginPlacement('new');
    const pending = studio.snapshot().pending!;
    studio.preview({ ...pending, sketch: { ...pending.sketch, overrides: {} } });
    expect(studio.snapshot().pending).toBe(pending);
    await studio.resolveRevision('update', { fin: 0 });
    expect(studio.snapshot().draft?.swimDesign).toEqual(design(0));
    expect(computeVolume(studio.snapshot().pending!.sketch).count).toBe(3);
    await studio.dispose();
});

it('rejects a swim design on an imported draft that fits alone but cannot fit alongside its placement', async () => {
    const studio = await openStudio(6);
    studio.beginPlacement('new');
    studio.place();
    await vi.waitFor(() => expect(studio.snapshot().status).toBe('Saved'));
    const world = studio.snapshot().world;
    const { swimDesign, ...plain } = world.objects[0];
    const lights = { effect: 'Lights', properties: { gloss: 50, transparency: 25, reflection: 10 } } as const;
    const faceFinishes = Object.fromEntries(Array.from({ length: 24000 }, (_, i) => [i, lights]));
    const sketch = { ...plain.sketch, grid: Array<number>(AREA).fill(1), faceFinishes };
    const draft = { ...plain, sketch };
    const entry: LibraryVersion = { format: 1, id: 'large', kind: 'Draft', parent: '', folder: 'Desk', world: { ...world, objects: [draft] } };
    expect(studio.openDraftCopy(entry, new Map())).toBe('');
    const before = studio.selection!;
    expect(studio.update({ ...before, swimDesign: design(0) })).toBe(false);
    expect(studio.snapshot().notice).toContain('4 MiB');
    expect(studio.selection).toBe(before);
    expect(studio.canUndo).toBe(false);
    await studio.dispose();
});

it('moves a hinge with its original end when a shape preset changes depth directly', async () => {
    const studio = await openStudio((2 * AREA + 1) * 6, 3);
    const before = studio.selection!;
    studio.update({ ...before, sketch: { ...before.sketch, depth: 5 } });
    expect(studio.selection?.swimDesign).toEqual(design((4 * AREA + 1) * 6));
    await studio.dispose();
});

it('keeps a locked original intact while allowing an explicitly repaired redraw as a new copy', async () => {
    const entries = captureOriginals();
    const studio = await openStudio(13);
    studio.update({ ...studio.selection!, parts: [tail] });
    const before = studio.selection!;
    studio.mode('Draw');
    studio.paint({ ...studio.sketch, grid: studio.sketch.grid.map((ink, i) => i === 2 ? 0 : ink) });
    studio.create();
    await studio.resolveRevision('update', { fin: 'remove' });
    expect(studio.snapshot().draft).toBe(before);
    expect(studio.snapshot().revision?.blocked).toMatch(/Unlock/);
    await studio.resolveRevision('copy', { fin: 'remove' });
    expect([...entries.values()]).toMatchObject([{ world: { objects: [before] } }]);
    expect(studio.selection?.swimDesign).toEqual(heading);
    expect(studio.selection?.id).not.toBe(before.id);
    await studio.dispose();
});

it('archives the original draft when copying a moved placement after a depth repair', async () => {
    const entries = captureOriginals();
    const studio = await openStudio((AREA + 1) * 6, 3);
    const before = studio.selection!;
    studio.beginPlacement('new');
    studio.placeAt({ x: 5, z: 7 });
    studio.depth(2);
    await studio.resolveRevision('copy', { fin: 6 });
    expect([...entries.values()]).toMatchObject([{ world: { objects: [before] } }]);
    expect(studio.selection?.swimDesign).toEqual(design(6));
    expect(studio.selection?.id).not.toBe(before.id);
    await studio.dispose();
});

it('requires both repairs before applying one undoable edit and preserves paint, animation and heading', async () => {
    const studio = await openStudio(6);
    const faceDesign = { version: 1, style: 'Pair', personality: 'Curious', face: 11, tint: 0x112233, flip: false } as const;
    const sketch = { ...studio.sketch, faceInks: { 17: 7 } };
    expect(studio.update({ ...studio.selection!, sketch, faceDesign })).toBe(true);
    studio.update({ ...studio.selection!, parts: [tail] });
    const before = studio.selection!;
    const carved = { ...sketch, overrides: { 1: 0 } };
    studio.paint(carved);
    await studio.resolveRevision('update', { fin: 'remove' });
    await studio.resolveRevision('update', { fin: 'remove', face: 11 });
    expect(studio.selection).toBe(before);
    await studio.resolveRevision('cancel');
    expect(studio.selection).toBe(before);
    studio.paint(carved);
    await studio.resolveRevision('update', { fin: 'remove', face: 17 });
    expect(studio.selection).toEqual({ ...before, sketch: carved, swimDesign: heading, faceDesign: { ...faceDesign, face: 17 } });
    studio.history(false);
    expect(studio.selection).toEqual(before);
    await studio.dispose();
});

it('keeps an eye on its painted end during depth changes and offers removal when its part is hidden', async () => {
    const studio = await openStudio(6);
    const faceDesign = { version: 1, style: 'Eye', personality: 'Curious', face: 17, tint: 0x112233, flip: false } as const;
    studio.update({ ...studio.selection!, sketch: { ...studio.sketch, faceInks: { 17: 5 } }, faceDesign });
    studio.depth(3);
    const face = 2 * AREA * 6 + 17;
    expect(studio.selection?.faceDesign).toEqual({ ...faceDesign, face });
    expect(studio.sketch.faceInks).toEqual({ [face]: 5 });
    studio.history(false);
    const before = studio.selection!;
    const parts = [{ ...tail, locked: false, hidden: true }];
    const hidden = { ...before, parts };
    expect(studio.update(hidden)).toBe(false);
    await studio.resolveRevision('update', { face: 17 });
    expect(studio.selection).toBe(before);
    await studio.resolveRevision('update', { face: 'remove' });
    const { faceDesign: removed, ...expected } = hidden;
    expect(studio.selection).toEqual(expected);
    await studio.dispose();
});
