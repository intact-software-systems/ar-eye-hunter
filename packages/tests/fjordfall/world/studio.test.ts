import {
    expect,
    it,
    vi
} from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    challengeCreation,
    challenges,
    starter
} from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import type { LibraryVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import type { RoomChange } from '../../../../apps/fjordfall/src/multiplayer/publication/room-edits.ts';
import { RoomSession } from '../../../../apps/fjordfall/src/multiplayer/room-session.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import type { ObjectPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import {
    createObject,
    createWorld,
    type FjordWorld
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

const openSession = vi.hoisted(() => vi.fn());
const openVersions = vi.hoisted(() => vi.fn());
vi.mock('@shared-web/browser/rallar.ts', () => ({ rallar: { data: { open: openVersions } } }));
vi.mock('../../../../apps/fjordfall/src/multiplayer/room-session.ts', () => ({ RoomSession: { open: openSession } }));

async function openStudio(beforeWrite?: () => void) {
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
                beforeWrite?.();
                slots.set(id, slot);
            },
            getAll: async () => [...slots.values()],
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    studio.paint({ ...studio.sketch, grid: studio.sketch.grid.map((_, index) => Number(index === 0)) });
    return studio;
}
it('keeps Make 3D edits private and restores tools and each workspace history', async () => {
    const studio = await openStudio();
    const source = studio.snapshot().world;
    studio.ink(6);
    studio.drawTool('Ellipse');
    studio.create();
    expect(studio.snapshot().mode).toBe('Create');
    const draft = studio.selection!;
    expect(draft.sketch).toEqual({ ...source.sketch, depth: 1 });
    expect(studio.canUndo).toBe(false);
    studio.ink(8);
    studio.tool('Paint');
    studio.sculpt({ id: draft.id, block: 0, face: 5 });
    studio.update({ ...studio.selection!, name: 'Skiff' });
    expect(studio.sketch.overrides[0]).toBe(8);
    expect(studio.snapshot().world).toBe(source);
    studio.history(false);
    studio.mode('Build');
    expect(studio.selection).toBeUndefined();
    expect(studio.canUndo).toBe(false);
    studio.mode('Draw');
    expect(studio.snapshot()).toMatchObject({ ink: 6, drawTool: 'Ellipse' });
    expect(studio.sketch).toEqual(source.sketch);
    studio.history(false);
    expect(computeVolume(studio.sketch).count).toBe(0);
    studio.mode('Create');
    expect(studio.snapshot()).toMatchObject({ ink: 8, tool: 'Paint', selected: draft.id });
    studio.history(true);
    expect(studio.selection?.name).toBe('Skiff');
    studio.beginPlacement('new');
    expect(studio.snapshot().notice).toContain('changed');
    expect(studio.snapshot().pending).toBeUndefined();
    studio.mode('Draw');
    studio.history(true);
    studio.mode('Create');
    studio.beginPlacement('new');
    expect(studio.snapshot()).toMatchObject({ mode: 'Build', pending: { name: 'Skiff' } });
    studio.placeAt({ x: 3, z: 1 });
    studio.mode('Draw');
    expect(studio.snapshot().pending).toBeUndefined();
    studio.mode('Build');
    expect(studio.snapshot().pending).toMatchObject({ x: 3, z: 1 });
    studio.cancelPlacement();
    expect(studio.snapshot()).toMatchObject({ mode: 'Create', tool: 'Paint' });
    expect(studio.selection?.name).toBe('Skiff');
    studio.beginPlacement('new');
    studio.place();
    expect(studio.snapshot().draft).toBeUndefined();
    expect(studio.snapshot().world.objects).toEqual([studio.selection]);
    expect(studio.selection?.sketch.overrides[0]).toBe(8);
    await studio.dispose();
});

it('retains Build selection and edits when drawing and undoing an independent sketch', async () => {
    const studio = await openStudio();
    studio.beginPlacement('new');
    studio.place();
    const placed = studio.selection!;
    studio.ink(11);
    studio.tool('Add');
    studio.mode('Draw');
    expect(studio.selection).toBeUndefined();
    studio.paint(placed.sketch);
    studio.mode('Build');
    expect(studio.snapshot()).toMatchObject({ selected: placed.id, ink: 11, tool: 'Add' });
    studio.update({ ...placed, name: 'New name' });
    studio.mode('Draw');
    studio.history(false);
    expect(studio.snapshot().world.objects[0].name).toBe('New name');
    studio.mode('Build');
    studio.history(false);
    expect(studio.snapshot().world.objects[0].name).toBe(placed.name);
    expect(computeVolume(studio.snapshot().world.sketch).count).toBe(0);
    await studio.dispose();
});

function createColumn(studio: Studio) {
    studio.create();
    studio.depth(6);
}

const wheel: ObjectPart = {
    id: 'wheel',
    name: 'Wheel',
    blocks: [5 * AREA],
    locked: false,
    hidden: false,
    pivot: 5 * AREA,
    axis: 'z',
    travel: 3,
    light: '#ffffff',
    ability: 'Automatic',
    clip: createClip('Spin', 'z', 3)
};

it('accepts shifted part and camera indices as one pull without allowing edits to a locked block', async () => {
    const studio = await openStudio();
    createColumn(studio);
    const before = {
        ...studio.selection!,
        camera: { block: 5 * AREA, yaw: 15, pitch: 0 },
        parts: [{ ...wheel, locked: true }]
    };
    studio.update(before);
    const pulled = {
        ...before,
        sketch: { ...before.sketch, depth: 7 },
        camera: { ...before.camera, block: 6 * AREA },
        parts: [{ ...wheel, locked: true, blocks: [6 * AREA], pivot: 6 * AREA }]
    };
    expect(studio.reshape({ ...pulled, id: 'other' })).toBe(false);
    expect(studio.reshape({ ...pulled, parts: [] })).toBe(false);
    expect(studio.reshape({ ...pulled, sketch: { ...pulled.sketch, overrides: { [6 * AREA]: 4 } } })).toBe(false);
    expect(studio.reshape(pulled)).toBe(true);
    expect(studio.selection).toEqual(pulled);
    studio.history(false);
    expect(studio.selection).toEqual(before);
    await studio.dispose();
});

it('changes depth in the interior, keeping both painted faces, the camera and a locked animated wheel', async () => {
    const studio = await openStudio();
    createColumn(studio);
    const car = {
        ...studio.selection!,
        sketch: { ...studio.sketch, overrides: { 0: 2, [5 * AREA]: 5 } },
        camera: { block: 5 * AREA, yaw: 15, pitch: 0 },
        parts: [{ ...wheel, locked: true }]
    };
    expect(studio.update(car)).toBe(true);
    studio.depth(10);
    expect(studio.sketch.overrides).toEqual({ 0: 2, [9 * AREA]: 5 });
    expect(studio.selection?.parts).toEqual([{ ...wheel, locked: true, blocks: [9 * AREA], pivot: 9 * AREA }]);
    expect(studio.selection?.camera).toEqual({ ...car.camera, block: 9 * AREA });
    studio.depth(2);
    expect(studio.sketch.overrides).toEqual({ 0: 2, [AREA]: 5 });
    studio.history(false);
    expect(studio.sketch.depth).toBe(10);
    studio.history(false);
    expect(studio.selection).toEqual(car);
    await studio.dispose();
});

it('previews destructive depth changes and lets Cancel leave the draft and history untouched', async () => {
    const studio = await openStudio();
    createColumn(studio);
    const before = {
        ...studio.selection!,
        sketch: { ...studio.sketch, overrides: { 0: 2, [2 * AREA]: 6, [5 * AREA]: 5 } },
        camera: { block: 2 * AREA, yaw: 15, pitch: 0 }
    };
    expect(studio.update(before)).toBe(true);
    studio.depth(1);
    expect(studio.selection).toEqual(before);
    expect(studio.snapshot().revision?.details.join(' ')).toMatch(/camera/i);
    await studio.resolveRevision('cancel');
    expect(studio.snapshot().revision).toBeUndefined();
    expect(studio.selection).toEqual(before);
    studio.depth(1);
    await studio.resolveRevision('update');
    expect(studio.sketch.overrides).toEqual({ 0: 5 });
    expect(studio.selection?.camera).toBeUndefined();
    studio.history(false);
    expect(studio.selection).toEqual(before);
    await studio.dispose();
});

it('previews a redraw, preserves compatible attributes and undoes its source together with the draft', async () => {
    const studio = await openStudio();
    createColumn(studio);
    const before = {
        ...studio.selection!,
        name: 'Car',
        sketch: { ...studio.sketch, overrides: { 0: 2, [5 * AREA]: 5 } },
        parts: [wheel],
        material: 'Metal' as const,
        rules: [{ id: 'spin', trigger: 'Interact', actions: [{ kind: 'Start animation', name: 'wheel', target: 'self' }] }] as const
    };
    expect(studio.update(before)).toBe(true);
    const original = studio.snapshot().world.sketch;
    studio.mode('Draw');
    const redraw = { ...original, grid: original.grid.map((value, i) => i === 1 ? 3 : value) };
    studio.paint(redraw);
    studio.create();
    expect(studio.snapshot().revision?.kind).toBe('Redraw');
    await studio.resolveRevision('cancel');
    expect(studio.snapshot().draft).toEqual(before);
    studio.create();
    await studio.resolveRevision('update');
    expect(studio.selection).toEqual({ ...before, sketch: { ...before.sketch, grid: redraw.grid } });
    expect(studio.snapshot().draftSource).toEqual(redraw);
    studio.history(false);
    expect(studio.snapshot().draftSource).toEqual(original);
    expect(studio.selection).toEqual(before);
    studio.history(true);
    expect(studio.snapshot().draftSource).toEqual(redraw);
    await studio.dispose();
});

it('tracks an explicit redraw copy of the challenge boat without crediting later duplicates and new drafts', async () => {
    const entries = new Map<string, LibraryVersion>();
    openVersions.mockResolvedValue({
        getEntries: async () => [...entries],
        set: async (id: string, version: LibraryVersion) => entries.set(id, version),
        close: async () => true
    });
    const studio = await openStudio();
    const boat = starter(challenges[0].rows);
    studio.paint(boat);
    studio.create();
    const first = studio.selection!;
    const tracked = challengeCreation(undefined, studio.snapshot());
    expect(tracked).toBe(first.id);
    studio.mode('Draw');
    studio.paint({ ...boat, grid: boat.grid.map((ink, i) => i === 0 ? 2 : ink) });
    studio.create();
    await studio.resolveRevision('copy');
    const copy = studio.selection!;
    expect(copy.id).not.toBe(first.id);
    const active = challengeCreation(tracked, studio.snapshot());
    expect(active).toBe(copy.id);
    studio.update(setAbility(copy, 'Float', true));
    studio.beginPlacement('new');
    studio.place();
    expect(studio.snapshot().world.objects.find((item) => item.id === active)?.abilities?.enabled).toContain('Float');
    studio.beginPlacement('copy');
    expect(challengeCreation(active, studio.snapshot())).toBe(copy.id);
    studio.placeAt({ x: 10, z: 2 });
    studio.place();
    studio.mode('Draw');
    studio.paint(boat);
    studio.create();
    expect(studio.selection?.id).not.toBe(copy.id);
    expect(challengeCreation(active, studio.snapshot())).toBe(copy.id);
    await studio.dispose();
});

it('saves the unmodified original before making a separate redraw with working local and external links', async () => {
    const entries = new Map<string, LibraryVersion>();
    openVersions.mockResolvedValue({
        getEntries: async () => [...entries],
        set: async (id: string, version: LibraryVersion) => entries.set(id, version),
        close: async () => true
    });
    const studio = await openStudio();
    studio.beginPlacement('new');
    studio.place();
    const gate = studio.selection!;
    studio.mode('Draw');
    studio.paint(gate.sketch);
    createColumn(studio);
    const original = {
        ...studio.selection!,
        parts: [wheel],
        rules: [{
            id: 'start',
            trigger: 'Interact',
            actions: [
                { kind: 'Start animation', name: 'wheel', target: 'self' },
                { kind: 'Toggle open', target: gate.id }
            ]
        }] as const
    };
    expect(studio.update(original)).toBe(true);
    studio.mode('Draw');
    const redraw = { ...studio.sketch, grid: studio.sketch.grid.map((ink, i) => i === 2 ? 2 : ink) };
    studio.paint(redraw);
    studio.create();
    expect(studio.snapshot().revision?.canCopy).toBe(true);
    openVersions.mockRejectedValueOnce(new Error('quota'));
    await studio.resolveRevision('copy');
    expect(studio.snapshot().notice).toMatch(/storage/);
    expect(studio.snapshot().draft).toEqual(original);
    await studio.resolveRevision('copy');
    expect([...entries.values()]).toMatchObject([{ kind: 'Creation', world: { objects: [original] } }]);
    expect(studio.snapshot().revision).toBeUndefined();
    expect(studio.snapshot().world.objects).toEqual([gate]);
    const copy = studio.selection!;
    expect(copy.id).not.toEqual(original.id);
    expect(copy.sketch.grid).toEqual(redraw.grid);
    expect(copy.parts?.[0].id).not.toBe(wheel.id);
    expect(copy.rules[0].actions).toEqual([
        { kind: 'Start animation', name: copy.parts?.[0].id, target: 'self' },
        { kind: 'Toggle open', target: gate.id }
    ]);
    expect(studio.canUndo).toBe(false);
    await studio.dispose();
});

it.each(['locked', 'hidden'] as const)('protects %s paint against reset during placement', async (flag) => {
    const studio = await openStudio();
    createColumn(studio);
    studio.paint({ ...studio.sketch, overrides: { [5 * AREA]: 4 } });
    const draft = { ...studio.selection!, parts: [{ ...wheel, [flag]: true }] };
    expect(studio.update(draft)).toBe(true);
    studio.beginPlacement('new');
    const pending = studio.snapshot().pending!;
    studio.preview({ ...pending, sketch: { ...pending.sketch, overrides: {} } });
    expect(studio.snapshot().pending?.sketch.overrides[5 * AREA]).toBe(4);
    expect(studio.snapshot().draft).toEqual(draft);
    expect(studio.snapshot().notice).toMatch(/unlock|show/i);
    studio.cancelPlacement();
    studio.history(false);
    expect(studio.selection?.parts).toBeUndefined();
    await studio.dispose();
});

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
it('duplicates a single creation with fresh rule and part IDs and redirects explicit self targets', async () => {
    const studio = await openStudio();
    createColumn(studio);
    studio.beginPlacement('new');
    studio.place();
    const source = studio.selection!;
    const original = {
        ...source,
        parts: [wheel],
        rules: [{
            id: 'my-rule',
            trigger: 'Interact',
            actions: [
                { kind: 'Toggle open', target: source.id },
                { kind: 'Start animation', target: source.id, name: wheel.id }
            ]
        }] as const
    };
    expect(studio.update(original)).toBe(true);
    studio.beginPlacement('copy');
    expect(studio.snapshot().pending).toMatchObject({ x: source.x + 2, name: source.name + ' copy' });
    studio.placeAt({ x: 0, z: 3 });
    studio.place();
    const copy = studio.selection!;
    expect(copy.id).not.toBe(source.id);
    expect(copy.rules[0].actions).toEqual([
        { kind: 'Toggle open', target: copy.id },
        { kind: 'Start animation', target: copy.id, name: copy.parts![0].id }
    ]);
    expect(copy.parts![0].id).not.toBe(wheel.id);
    expect(copy.rules[0].id).not.toBe('my-rule');
    expect(studio.snapshot().world.objects[0]).toEqual(original);
    await studio.dispose();
});

it('rejects overlap, sculpts a duplicate independently and restores external links on undo', async () => {
    const studio = await openStudio();
    createColumn(studio);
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
    await studio.files.save();
    const before = studio.snapshot().world;
    await studio.files.import(new File(['{}'], 'corrupt.json'));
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
    await studio.files.save();
    const before = studio.snapshot().world;
    const read = Promise.withResolvers<string>();
    const slow = new File([], 'slow.json');
    slow.text = () => read.promise;
    const pending = studio.files.import(slow);
    await studio.files.newWorld();
    const recent = studio.snapshot().world;
    read.resolve(JSON.stringify(before));
    await pending;
    expect(studio.snapshot().world).toBe(recent);
    await studio.dispose();
});

it('keeps private slots locked throughout an in-flight room connection', async () => {
    const studio = await openStudio();
    await studio.files.save();
    const original = studio.snapshot().world;
    const login = Promise.withResolvers<never>();
    const joining = studio.join(() => login.promise);
    await studio.files.newWorld();
    expect(studio.snapshot().world).toBe(original);
    expect(studio.snapshot().busy).toBe(true);
    login.reject(new Error('offline'));
    await joining;
    expect(studio.snapshot().busy).toBe(false);
    expect(studio.snapshot().notice).toContain('room');
    await studio.dispose();
});

function leaseSession() {
    let active = false;
    const acquire = vi.fn(async () => true);
    return {
        acquire: async () => {
            active = await acquire();
            return active;
        },
        grant: acquire,
        get active() {
            return active;
        },
        token: vi.fn((): string | undefined => active ? 'lease' : undefined),
        preview: vi.fn(),
        release() {
            active = false;
        },
        list: []
    };
}
async function joinRoom(
    studio: Studio,
    world: FjordWorld,
    options: { leases: ReturnType<typeof leaseSession>; edit?: (proposal: FjordWorld) => void; } = { leases: leaseSession() }
) {
    const { leases, edit = vi.fn() } = options;
    await studio.files.save();
    const attached = Promise.withResolvers<(change: RoomChange) => void>();
    openSession.mockResolvedValueOnce({
        head: { world, revision: 1, author: 'host' },
        world,
        leases,
        edits: { edit, saving: false },
        attach: attached.resolve,
        close: async () => {}
    });
    await studio.join((local) => RoomSession.open({ roomId: 'cove' }, local));
    return attached.promise;
}

async function openWorkshop() {
    const studio = await openStudio();
    const world = studio.snapshot().world;
    const gate = {
        ...createObject(world, 'gate', { x: 3, z: 2 }),
        turns: 1,
        rules: [{ id: 'ring', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: 'gate' }] }] as const
    };
    const button = {
        ...createObject(world, 'button', { x: 3.65, z: 2 }),
        rules: [{ id: 'open', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: gate.id }] }] as const
    };
    expect(studio.commit({ ...world, objects: [gate, button] })).toBe(true);
    studio.mode('Build');
    studio.select(gate.id);
    await studio.editCreation();
    return { studio, gate, button };
}

it('moves a group about its chosen anchor, preserves height offsets and undoes it as one edit', async () => {
    const { studio, gate, button } = await openWorkshop();
    studio.cancelEdit();
    const sensor = { ...button, x: 6, z: 2, height: 2 };
    studio.update(sensor);
    studio.multi([button.id, gate.id]);
    expect(studio.group([button.id, gate.id], gate.id)).toBe(true);
    expect(studio.snapshot().multi).toBeUndefined();
    const grouped = studio.snapshot().world;
    expect(grouped.objects.map((item) => item.group)).toEqual([gate.id, gate.id]);
    studio.select(button.id);
    studio.beginPlacement('move');
    expect(studio.snapshot().pending?.id).toBe(gate.id);
    studio.preview({ ...studio.snapshot().pending!, x: 0, z: 4, height: 1, turns: 2 });
    expect(studio.snapshot().companions).toMatchObject([{ id: button.id, x: 0, z: 1, height: 3, turns: 1 }]);
    expect(studio.snapshot().world).toBe(grouped);
    studio.place();
    expect(studio.snapshot().companions).toBeUndefined();
    expect(studio.snapshot().world.objects).toMatchObject([
        { id: gate.id, x: 0, z: 4, turns: 2 },
        { id: button.id, x: 0, z: 1, height: 3, turns: 1 }
    ]);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(grouped);
    studio.history(true);
    expect(studio.ungroup()).toBe(true);
    expect(studio.snapshot().world.objects.every((item) => !item.group)).toBe(true);
    await studio.dispose();
});

it('duplicates linked members with a new anchor, remaps links and refuses a partial collision', async () => {
    const { studio, gate, button } = await openWorkshop();
    studio.cancelEdit();
    studio.update({ ...button, x: 6 });
    expect(studio.group([gate.id, button.id], gate.id)).toBe(true);
    const original = studio.snapshot().world;
    studio.beginPlacement('copy');
    const copied = studio.snapshot().pending!;
    const member = studio.snapshot().companions![0];
    expect(copied.id).not.toBe(gate.id);
    expect(member.id).not.toBe(button.id);
    expect(copied.group).toBe(copied.id);
    expect(member.group).toBe(copied.id);
    expect(member.rules[0].actions[0].target).toBe(copied.id);
    studio.placeAt({ x: 0, z: 2 });
    expect(studio.snapshot().invalid).toMatch(/overlap/);
    studio.place();
    expect(studio.snapshot().world).toBe(original);
    studio.placeAt({ x: 8, z: 2 });
    studio.place();
    expect(studio.snapshot().world.objects).toHaveLength(4);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(original);
    await studio.dispose();
});

it('supports member edits, changing the anchor and removing the anchor without dangling groups', async () => {
    const { studio, gate, button } = await openWorkshop();
    studio.cancelEdit();
    expect(studio.group([gate.id, button.id], gate.id)).toBe(true);
    studio.select(button.id);
    await studio.editCreation();
    expect(studio.update({ ...studio.selection!, name: 'New switch' })).toBe(true);
    studio.applyChanges();
    expect(studio.selection).toMatchObject({ group: gate.id, name: 'New switch' });
    expect(studio.group([gate.id, button.id], button.id)).toBe(true);
    expect(studio.snapshot().world.objects.map((item) => item.group)).toEqual([button.id, button.id]);
    studio.select(button.id);
    studio.remove();
    expect(studio.snapshot().world.objects).toEqual([gate]);
    studio.history(false);
    expect(studio.snapshot().world.objects).toHaveLength(2);
    await studio.dispose();
});

it('abandons the whole move when a peer changes one companion', async () => {
    const studio = await openStudio();
    const anchor = { ...createObject(studio.snapshot().world, 'gate', { x: 3, z: 2 }), group: 'gate' };
    const button = { ...anchor, id: 'switch', x: 6 };
    const world = { ...createWorld('shared'), objects: [anchor, button] };
    const report = await joinRoom(studio, world);
    studio.select(anchor.id);
    studio.beginPlacement('move');
    studio.placeAt({ x: 1, z: 3 });
    expect(studio.snapshot().companions).toHaveLength(1);
    const theirs = { ...world, objects: [anchor, { ...button, x: 7 }] };
    report({ world: theirs, resetHistory: true });
    expect(studio.snapshot().pending).toBeUndefined();
    expect(studio.snapshot().companions).toBeUndefined();
    expect(studio.snapshot().notice).toMatch(/changed/);
    studio.place();
    expect(studio.snapshot().world).toEqual(theirs);
    await studio.dispose();
});

it('rejects repeated IDs before starting a paste and moves a patrol route about the anchor', async () => {
    const studio = await openStudio();
    const anchor = createObject(studio.snapshot().world, 'a', { x: 2, z: 2 });
    const member = { ...anchor, id: 'b', x: 5 };
    const patrol = {
        ...member,
        behavior: { ...defaultBehavior(member), kind: 'Patrol' as const, route: [{ x: 6, z: 2 }] }
    };
    studio.beginCollection([anchor, anchor, patrol]);
    expect(studio.snapshot().pending).toBeUndefined();
    studio.beginCollection([anchor, patrol]);
    studio.preview({ ...studio.snapshot().pending!, turns: 1, x: 3 });
    studio.place();
    expect(studio.snapshot().world.objects[1].behavior).toMatchObject({
        home: { x: 3, z: -1 },
        route: [{ x: 3, z: -2 }]
    });
    await studio.dispose();
});

it('applies an isolated edit once, preserving both directions of links and the world transform', async () => {
    const { studio, gate, button } = await openWorkshop();
    const before = studio.snapshot().world;
    expect(studio.snapshot()).toMatchObject({ mode: 'Create', editing: gate });
    expect(studio.canUndo).toBe(false);
    expect(studio.update({ ...studio.selection!, name: 'Open gate', x: 7, turns: 3 })).toBe(true);
    studio.depth(4);
    expect(studio.snapshot().world).toBe(before);
    studio.applyChanges();
    expect(studio.snapshot().editing).toBeUndefined();
    expect(studio.snapshot().mode).toBe('Build');
    const changed = { ...gate, name: 'Open gate', sketch: { ...gate.sketch, depth: 4 } };
    expect(studio.selection).toEqual(changed);
    expect(studio.snapshot().world.objects).toEqual([changed, button]);
    expect(studio.snapshot().world.sketch).toEqual(before.sketch);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(before);
    studio.history(true);
    expect(studio.selection).toEqual(changed);
    await studio.dispose();
});

it('leaves the working copy intact when a Build depth edit targets its original', async () => {
    const { studio, gate } = await openWorkshop();
    studio.update({ ...gate, name: 'Unfinished work' });
    studio.mode('Build');
    studio.depth(5);
    expect(studio.snapshot().draft?.name).toBe('Unfinished work');
    expect(studio.snapshot().world.objects[0]).toEqual(gate);
    expect(studio.snapshot().notice).toMatch(/editing/);
    studio.mode('Create');
    studio.cancelEdit();
    expect(studio.selection).toEqual(gate);
    await studio.dispose();
});

it('repositions a larger revision before applying it and permits returning to its private edit', async () => {
    const { studio, gate } = await openWorkshop();
    studio.depth(16);
    studio.applyChanges();
    expect(studio.snapshot()).toMatchObject({ mode: 'Build', pending: { id: gate.id }, placement: 'move' });
    expect(studio.snapshot().invalid).toMatch(/overlap/);
    studio.place();
    expect(studio.snapshot().world.objects[0]).toEqual(gate);
    studio.cancelPlacement();
    expect(studio.snapshot().mode).toBe('Create');
    expect(studio.sketch.depth).toBe(16);
    studio.applyChanges();
    studio.placeAt({ x: 5, z: 2 });
    studio.place();
    expect(studio.snapshot().editing).toBeUndefined();
    expect(studio.selection).toMatchObject({ id: gate.id, x: 5, sketch: { depth: 16 } });
    studio.history(false);
    expect(studio.selection).toEqual(gate);
    await studio.dispose();
});

it('places an independent revision with new self references and leaves the source alone', async () => {
    const { studio, gate, button } = await openWorkshop();
    studio.update({ ...studio.selection!, name: 'Side door' });
    studio.saveAsNew();
    expect(studio.snapshot().placement).toBe('copy');
    studio.placeAt({ x: 7, z: 2 });
    studio.place();
    const copy = studio.selection!;
    expect(copy.id).not.toBe(gate.id);
    expect(copy.name).toBe('Side door');
    expect(copy.rules[0].actions[0].target).toBe(copy.id);
    expect(studio.snapshot().world.objects).toEqual([gate, button, copy]);
    expect(studio.snapshot().editing).toBeUndefined();
    await studio.dispose();
});

it('retains an edit when the room refuses it and never applies over a remote revision', async () => {
    const studio = await openStudio();
    const gate = createObject(studio.snapshot().world, 'gate', { x: 3, z: 2 });
    const world = { ...createWorld('shared'), objects: [gate] };
    const report = await joinRoom(studio, world);
    studio.select(gate.id);
    await studio.editCreation();
    studio.update({ ...gate, name: 'My gate' });
    studio.applyChanges();
    report({ world, resetHistory: true, notice: 'Editing is paused.' });
    studio.mode('Create');
    expect(studio.selection?.name).toBe('My gate');
    const theirs = { ...gate, name: 'Remote gate' };
    report({ world: { ...world, objects: [theirs] }, resetHistory: true });
    studio.applyChanges();
    expect(studio.snapshot().notice).toMatch(/changed/i);
    expect(studio.snapshot().world.objects).toEqual([theirs]);
    studio.saveAsNew();
    studio.placeAt({ x: 5, z: 2 });
    studio.place();
    report({ world: structuredClone(studio.snapshot().world), resetHistory: false });
    expect(studio.snapshot().editing).toBeUndefined();
    expect(studio.snapshot().world.objects[0]).toEqual(theirs);
    expect(studio.selection?.name).toBe('My gate');
    await studio.dispose();
});

it('keeps private edits and history when the room refuses a placement, then consumes them on acceptance', async () => {
    const studio = await openStudio();
    const world = { ...createWorld('shared'), sketch: studio.sketch };
    const report = await joinRoom(studio, world);
    studio.create();
    const draft = studio.selection!;
    studio.update({ ...draft, name: 'Lifeboat' });
    studio.beginPlacement('new');
    studio.place();
    expect(studio.selection?.name).toBe('Lifeboat');
    report({ world, resetHistory: true, notice: 'Editing is paused.' });
    expect(studio.snapshot().notice).toBe('Editing is paused.');
    expect(studio.snapshot().world.objects).toHaveLength(0);
    studio.mode('Create');
    expect(studio.selection?.name).toBe('Lifeboat');
    studio.history(false);
    expect(studio.selection).toEqual(draft);
    studio.history(true);
    studio.beginPlacement('new');
    studio.place();
    report({ world: structuredClone(studio.snapshot().world), resetHistory: false });
    expect(studio.snapshot().draft).toBeUndefined();
    expect(studio.selection?.name).toBe('Lifeboat');
    await studio.dispose();
});

it('ignores late edit refusals from a room after leaving', async () => {
    const studio = await openStudio();
    const original = studio.snapshot().world;
    const world = { ...createWorld('shared'), sketch: original.sketch };
    const report = await joinRoom(studio, world);
    expect(studio.snapshot().world).toBe(world);
    studio.beginPlacement('new');
    const pending = studio.snapshot().pending;
    expect(pending).toBeDefined();
    report({ world, resetHistory: false });
    expect(studio.snapshot().pending).toBe(pending);
    await studio.leave();
    report({ world, notice: 'Edit refused' });
    expect(studio.snapshot().world).toBe(original);
    await studio.dispose();
});

it('keeps a rotated move through an unrelated remote pixel and rechecks the destination', async () => {
    const studio = await openStudio();
    const source = createObject(studio.snapshot().world, 'fish', { x: 3, z: 3 });
    const world = { ...createWorld('shared'), objects: [source] };
    const report = await joinRoom(studio, world);
    studio.select(source.id);
    studio.beginPlacement('move');
    const moved = { ...source, x: 5, turns: 1 };
    studio.preview(moved);

    const painted = structuredClone({ ...world, sketch: source.sketch });
    report({ world: painted, resetHistory: true });
    expect(studio.snapshot().pending).toEqual(moved);
    expect(studio.snapshot().world.sketch.grid[0]).toBe(1);
    const obstacle = { ...source, id: 'stone', x: 5 };
    report({ world: { ...painted, objects: [source, obstacle] }, resetHistory: true });
    expect(studio.snapshot().invalid).toContain('overlap');
    expect(studio.snapshot().pending).toEqual(moved);
    studio.place();
    expect(studio.selection?.x).toBe(3);

    report({ world: painted, resetHistory: true });
    expect(studio.snapshot().invalid).toBe('');
    studio.place();
    expect(studio.selection).toEqual(moved);
    expect(studio.snapshot().world.sketch.grid[0]).toBe(1);
    await studio.dispose();
});

it.each(['moves', 'removes'])('cancels a move with a visible conflict when the room %s its source', async (action) => {
    const studio = await openStudio();
    const source = createObject(studio.snapshot().world, 'fish', { x: 3, z: 3 });
    const world = { ...createWorld('shared'), objects: [source] };
    const report = await joinRoom(studio, world);
    studio.select(source.id);
    studio.beginPlacement('move');
    studio.placeAt({ x: 5, z: 3 });
    const objects = action === 'moves' ? [{ ...source, x: -3 }] : [];
    report({ world: { ...world, objects }, resetHistory: true });
    expect(studio.snapshot().pending).toBeUndefined();
    expect(studio.snapshot().notice).toBeTruthy();
    expect(studio.snapshot().tool).toBe('Orbit');
    studio.place();
    expect(studio.snapshot().world.objects).toEqual(objects);
    await studio.dispose();
});

it('keeps preview depth on independent updates but cannot consume another player’s changed sketch', async () => {
    const studio = await openStudio();
    const world = { ...createWorld('shared'), sketch: studio.sketch };
    const report = await joinRoom(studio, world);
    studio.beginPlacement('new');
    const pending = studio.snapshot().pending!;
    studio.preview({ ...pending, sketch: { ...pending.sketch, depth: 2 } });
    const remote = { ...world, objects: [createObject(world, 'fish', { x: 3, z: 3 })] };
    report({ world: structuredClone(remote), resetHistory: true });
    expect(studio.snapshot().pending?.sketch.depth).toBe(2);
    report({ world: { ...remote, sketch: { ...remote.sketch, depth: 4 } }, resetHistory: true });
    expect(studio.snapshot().notice).toBeTruthy();
    expect(studio.snapshot().pending).toBeUndefined();
    studio.place();
    expect(studio.snapshot().world.sketch.depth).toBe(4);
    await studio.dispose();
});

it('keeps an independent copy after its original is removed', async () => {
    const studio = await openStudio();
    const source = createObject(studio.snapshot().world, 'fish', { x: 3, z: 3 });
    const world = createWorld('shared');
    const report = await joinRoom(studio, { ...world, objects: [source] });
    studio.select(source.id);
    studio.beginPlacement('copy');
    const copy = studio.snapshot().pending!;
    report({ world, resetHistory: true });
    studio.place();
    expect(studio.snapshot().world.objects).toEqual([copy]);
    expect(copy.id).not.toBe(source.id);
    await studio.dispose();
});

it('returns a guest to Orbit when a host round interrupts Move and rejects a stray sculpt hit', async () => {
    const studio = await openStudio();
    const fish = createObject(studio.snapshot().world, 'fish', { x: 3, z: 3 });
    const world = { ...createWorld('shared'), objects: [fish] };
    const report = await joinRoom(studio, world);
    studio.select(fish.id);
    studio.beginPlacement('move');
    studio.placeAt({ x: 6, z: 3 });
    expect(studio.snapshot().pending?.x).toBe(6);

    report({ world, playing: true });
    report({ world, playing: false });
    const hit = { id: fish.id, block: 0, face: 5 };
    studio.sculpt(hit);
    expect(studio.selection?.sketch.overrides).toEqual({});
    expect(studio.canUndo).toBe(false);
    expect(studio.snapshot()).toMatchObject({ mode: 'Build', tool: 'Orbit', pending: undefined, selected: fish.id });

    studio.tool('Paint');
    studio.sculpt(hit);
    expect(studio.selection?.sketch.overrides[0]).toBe(3);
    await studio.dispose();
});

it('never treats a placement hit as a paint command', async () => {
    const studio = await openStudio();
    studio.beginPlacement('new');
    studio.place();
    const fish = studio.selection!;
    studio.beginPlacement('move');
    studio.sculpt({ id: fish.id, block: 0, face: 5 });
    expect(studio.selection?.sketch.overrides).toEqual({});
    expect(studio.snapshot().pending).toEqual(fish);
    await studio.dispose();
});

it('tests a candidate privately, discards Back and makes Keep a single undo step', async () => {
    const studio = await openStudio();
    studio.beginPlacement('new');
    studio.place();
    const before = studio.snapshot().world;
    const candidate = { ...studio.selection!, speed: 14 };
    studio.tryObject(candidate, 'Drive');
    expect(studio.snapshot().world).toBe(before);
    expect(studio.snapshot().testing?.world.objects[0].speed).toBe(14);
    studio.finishTest(false);
    expect(studio.snapshot().world).toBe(before);
    expect(studio.snapshot().mode).toBe('Build');
    studio.tryObject(candidate, 'Drive');
    studio.finishTest(true);
    expect(studio.selection?.speed).toBe(14);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(before);
    await studio.dispose();
});

it('restores the draft selection and part tool when a room edit interrupts a private test', async () => {
    const studio = await openStudio();
    const world = { ...createWorld('shared'), sketch: studio.sketch };
    const report = await joinRoom(studio, world);
    studio.create();
    const draft = studio.selection!;
    studio.tool('Camera');
    studio.partTool({ object: draft.id, part: '', blocks: [0], isolate: false, subtract: false, shape: 'Brush' });
    const partTool = studio.snapshot().partTool;
    studio.tryObject({ ...draft, speed: 12 }, 'Drive');
    expect(studio.snapshot().mode).toBe('Play');
    const other = createObject(world, 'other', { x: 7, z: 4 });
    report({ world: { ...world, objects: [other] }, resetHistory: true });
    const restored = studio.snapshot();
    expect(restored.mode).toBe('Create');
    expect(restored.selected).toBe(draft.id);
    expect(restored.draft).toEqual(draft);
    expect(restored.tool).toBe('Camera');
    expect(restored.partTool).toEqual(partTool);
    expect(restored.world.objects).toEqual([other]);
    await studio.dispose();
});

it('tests the private draft without committing course props or replacing the selected tool', async () => {
    const studio = await openStudio();
    studio.create();
    studio.tool('Paint');
    const before = studio.snapshot();
    const candidate = { ...studio.selection!, speed: 12 };
    studio.tryObject(candidate, 'Drive');
    expect(studio.snapshot().mode).toBe('Play');
    expect(studio.snapshot().testing?.world.objects.some((item) => item.id === candidate.id)).toBe(true);
    studio.finishTest(false);
    expect(studio.snapshot()).toMatchObject({ mode: 'Create', draft: before.draft, tool: 'Paint', selected: before.selected });
    studio.tryObject(candidate, 'Drive');
    studio.finishTest(true);
    expect(studio.selection?.speed).toBe(12);
    expect(studio.snapshot().world).toBe(before.world);
    studio.history(false);
    expect(studio.selection).toEqual(before.draft);
    await studio.dispose();
});

it('requires an active lease before editing and before apply, retaining a revoked draft', async () => {
    const studio = await openStudio();
    const gate = createObject(studio.snapshot().world, 'gate', { x: 3, z: 2 });
    const world = { ...createWorld('shared'), objects: [gate] };
    const leases = leaseSession();
    const proposals: FjordWorld[] = [];
    const edit = (proposal: FjordWorld) => proposals.push(proposal);
    await joinRoom(studio, world, { leases, edit });
    studio.select(gate.id);
    leases.grant.mockResolvedValueOnce(false);
    await studio.editCreation();
    expect(studio.snapshot().editing).toBeUndefined();
    await studio.editCreation();
    const draft = { ...gate, name: 'Mine' };
    studio.update(draft);
    expect(leases.preview).toHaveBeenCalledWith(draft);
    leases.token.mockReturnValue(undefined);
    studio.applyChanges();
    expect(proposals).toEqual([]);
    expect(studio.snapshot().draft).toEqual(draft);
    studio.cancelEdit();
    expect(leases.active).toBe(false);
    await studio.dispose();
});
it('releases a late grant after the player switches away', async () => {
    const studio = await openStudio();
    const gate = createObject(studio.snapshot().world, 'gate', { x: 3, z: 2 });
    const leases = leaseSession(), grant = Promise.withResolvers<boolean>();
    await joinRoom(studio, { ...createWorld('shared'), objects: [gate] }, { leases });
    studio.select(gate.id);
    leases.grant.mockReturnValueOnce(grant.promise);
    const request = studio.editCreation();
    studio.mode('Draw');
    grant.resolve(true);
    await request;
    expect(leases.active).toBe(false);
    expect(studio.snapshot().editing).toBeUndefined();
    await studio.dispose();
});

it('signals a new release only to the first Play session that consumes it', async () => {
    const studio = await openStudio();
    studio.beginPlacement('new');
    studio.place();
    const placed = studio.selection!;
    studio.mode('Play', placed.id);
    expect(studio.takeRelease()).toBe(placed.id);
    expect(studio.takeRelease()).toBeUndefined();
    studio.mode('Build');
    studio.mode('Play', placed.id);
    studio.mode('Build');
    studio.mode('Play');
    expect(studio.takeRelease()).toBeUndefined();
    await studio.dispose();
});

it('archives one independent drawing and pins the placed model to the durable version', async () => {
    const studio = await openStudio();
    const versions = new Map<string, LibraryVersion>();
    openVersions.mockResolvedValue({
        getEntries: async () => [...versions.entries()],
        set: async (id: string, version: LibraryVersion) => {
            versions.set(id, version);
        },
        close: async () => true
    });
    studio.create();
    const source = studio.snapshot().world.sketch;
    studio.beginPlacement('new');
    await Promise.all([studio.confirmPlacement(), studio.confirmPlacement()]);
    expect(versions.size).toBe(1);
    const [entry] = versions.values();
    expect(entry.world.sketch).toEqual(source);
    expect(entry.kind).toBe('Draft');
    expect(studio.snapshot().world.objects.map((item) => item.libraryVersion)).toEqual([entry.id]);
    expect(studio.snapshot().world.sketch.grid.some(Boolean)).toBe(false);
    await vi.waitFor(() => expect(studio.snapshot().status).toBe('Saved'));
    expect(studio.openDraftCopy(entry, new Map())).toBe('');
    expect(studio.snapshot().mode).toBe('Create');
    expect(studio.snapshot().world.sketch).toEqual(source);
    expect(studio.snapshot().draft?.id).not.toBe(entry.world.objects[0].id);
    expect(studio.openDraftCopy(entry, new Map())).toMatch(/finish/i);
    await studio.dispose();
});
it.each(['Draw', 'Create', 'Play'] as const)('keeps the placement when %s is requested during the library write', async (mode) => {
    const studio = await openStudio();
    studio.create();
    studio.beginPlacement('new');
    const writing = Promise.withResolvers<void>();
    openVersions.mockResolvedValueOnce({ getEntries: async () => [], set: () => writing.promise, close: async () => true });
    const placing = studio.confirmPlacement();
    studio.mode(mode);
    writing.resolve();
    await placing;
    expect(studio.snapshot().world.objects).toHaveLength(1);
    expect(studio.snapshot().mode).toBe('Build');
    await studio.dispose();
});
it('keeps the placement in its original world when another world is requested during the library write', async () => {
    const studio = await openStudio();
    studio.create();
    studio.beginPlacement('new');
    await studio.files.save();
    await studio.files.draftSave;
    const original = studio.snapshot().world;
    const writing = Promise.withResolvers<void>();
    openVersions.mockResolvedValueOnce({ getEntries: async () => [], set: () => writing.promise, close: async () => true });

    const placing = studio.confirmPlacement();
    await studio.files.newWorld();
    writing.resolve();
    await placing;
    expect(studio.snapshot().world.id).toBe(original.id);
    expect(studio.snapshot().world.objects).toHaveLength(1);
    await studio.dispose();
});

it('preserves the pending drawing on quota failure and ignores stale placement after cancellation', async () => {
    const studio = await openStudio();
    studio.create();
    studio.beginPlacement('new');
    const view = studio.snapshot();
    openVersions.mockRejectedValueOnce(new Error('quota'));
    await studio.confirmPlacement();
    expect(studio.snapshot().notice).toMatch(/storage/);
    expect(studio.snapshot().world).toBe(view.world);
    expect(studio.snapshot().pending).toBe(view.pending);
    const writing = Promise.withResolvers<void>();
    openVersions.mockResolvedValueOnce({ getEntries: async () => [], set: () => writing.promise, close: async () => true });
    const placing = studio.confirmPlacement();
    expect(studio.savingPlacement).toBe(true);
    studio.cancelPlacement();
    writing.resolve();
    await placing;
    expect(studio.savingPlacement).toBe(false);
    expect(studio.snapshot().world.objects).toHaveLength(0);
    expect(studio.snapshot().draft).toBe(view.draft);
    expect(studio.snapshot().mode).toBe('Create');
    await studio.dispose();
});

it('skips the library write when the player moves the preview before storage opens', async () => {
    const studio = await openStudio();
    studio.create();
    studio.beginPlacement('new');
    const archived = new Map<string, LibraryVersion>();
    const ready = Promise.withResolvers<void>();
    openVersions.mockResolvedValueOnce({
        getEntries: async () => {
            await ready.promise;
            return [];
        },
        set: async (id: string, entry: LibraryVersion) => {
            archived.set(id, entry);
        },
        close: async () => true
    });
    const placing = studio.confirmPlacement();
    studio.placeAt({ x: 4, z: 3 });
    ready.resolve();
    await placing;
    expect(archived.size).toBe(0);
    expect(studio.snapshot().pending?.x).toBe(4);
    expect(studio.snapshot().world.objects).toHaveLength(0);
    await studio.dispose();
});
it('does not archive shared placements in a private library', async () => {
    const studio = await openStudio();
    await joinRoom(studio, { ...studio.snapshot().world, id: 'shared' });
    const archived = new Map<string, LibraryVersion>();
    openVersions.mockResolvedValue({
        getEntries: async () => [...archived.entries()],
        set: async (id: string, entry: LibraryVersion) => {
            archived.set(id, entry);
        },
        close: async () => true
    });
    studio.create();
    studio.beginPlacement('new');
    await studio.confirmPlacement();
    expect(studio.snapshot().world.objects).toHaveLength(1);
    expect(archived.size).toBe(0);
    expect(studio.snapshot().world.objects[0].libraryVersion).toBeUndefined();
    await studio.dispose();
});

it('removes painted faces with the picked block and restores both on undo', async () => {
    const studio = await openStudio();
    createColumn(studio);
    studio.paint({ ...studio.sketch, faceInks: { 4: 3 } });
    studio.tool('Remove');
    studio.sculpt({ id: studio.selection!.id, block: 0, face: 4 });
    expect(studio.sketch.overrides[0]).toBe(0);
    expect(studio.sketch.faceInks).toBeUndefined();
    studio.history(false);
    expect(studio.sketch.faceInks).toEqual({ 4: 3 });
    await studio.dispose();
});
it('uses a plain drawing source for a library draft with only a painted model', async () => {
    const studio = await openStudio();
    const sketch = { ...studio.sketch, faceInks: { 4: 3 } };
    studio.history(false);
    await vi.waitFor(() => expect(studio.snapshot().status).toBe('Saved'));
    const world = createWorld('shelf');
    const item = { ...createObject(world, 'cube', { x: 0, z: 7 }), sketch };
    expect(studio.openDraftCopy({ format: 1, id: 'v1', kind: 'Draft', folder: 'Shelf', parent: '', world: { ...world, objects: [item] } }, new Map())).toBe('');
    expect(studio.snapshot().draftSource?.faceInks).toBeUndefined();
    expect(studio.sketch.faceInks).toEqual({ 4: 3 });
    await studio.dispose();
});

it('keeps a solo path and patrol home relative to the creation through placement, turning and duplication', async () => {
    const studio = await openStudio();
    try {
        const source = createObject(studio.snapshot().world, 'walker', { x: 0, z: 4 });
        const mover = setAbility(source, 'Move', true);
        studio.beginCollection([{ ...mover, abilities: { ...mover.abilities!, route: [{ x: 3, z: 4 }] } }]);
        studio.preview({ ...studio.snapshot().pending!, x: 6, turns: 1 });
        expect(studio.snapshot().pending?.abilities?.route).toEqual([{ x: 6, z: 1 }]);
        studio.place();
        studio.beginPlacement('copy');
        expect(studio.snapshot().pending?.abilities?.route).toEqual([{ x: 8, z: 1 }]);
        studio.cancelPlacement();
        studio.beginCollection([{ ...source, id: 'wander', behavior: { ...defaultBehavior(source), kind: 'Wander' } }]);
        studio.placeAt({ x: -5, z: 7 });
        expect(studio.snapshot().pending?.behavior?.home).toEqual({ x: -5, z: 7 });
    }
    finally {
        await studio.dispose();
    }
});

it('previews resizing a group, cancels without edits and undoes a confirmed resize in one step', async () => {
    const { studio, gate, button } = await openWorkshop();
    studio.cancelEdit();
    studio.update({ ...button, x: 6, height: 2 });
    studio.group([gate.id, button.id], gate.id);
    const before = studio.snapshot().world;
    studio.beginPlacement('move');
    studio.preview({ ...studio.snapshot().pending!, scale: 1.5 });
    expect(studio.snapshot().companions).toMatchObject([{ x: 7.5, height: 3, scale: 1.5 }]);
    studio.cancelPlacement();
    expect(studio.snapshot().world).toEqual(before);
    studio.beginPlacement('move');
    studio.preview({ ...studio.snapshot().pending!, scale: .5 });
    await studio.confirmPlacement();
    expect(studio.snapshot().world.objects).toMatchObject([{ scale: .5 }, { x: 4.5, height: 1, scale: .5 }]);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(before);
    await studio.dispose();
});

it('keeps size with placement across workspace switches without resizing the draft on cancel', async () => {
    const studio = await openStudio();
    studio.create();
    studio.beginPlacement('new');
    const item = studio.snapshot().pending!;
    studio.preview({ ...item, scale: 1.5 });
    studio.mode('Create');
    expect(studio.selection!.scale).toBeUndefined();
    studio.mode('Build');
    expect(studio.snapshot().pending?.scale).toBe(1.5);
    studio.preview({ ...studio.snapshot().pending!, sketch: { ...item.sketch, depth: 3 } });
    studio.cancelPlacement();
    expect(studio.selection!.sketch.depth).toBe(3);
    expect(studio.selection!.scale).toBeUndefined();
    await studio.dispose();
});

it('attaches a snapped creation in one undo and rejects stale or unaligned placement', async () => {
    const { studio, gate, button } = await openWorkshop();
    studio.cancelEdit();
    studio.select(button.id);
    studio.beginPlacement('move');
    const before = studio.snapshot().world;
    const snap = { target: gate, face: 'Top' as const, across: 0, along: 0 };
    await studio.confirmPlacement(snap);
    expect(studio.snapshot().world).toEqual(before);
    expect(studio.snapshot().notice).toMatch(/snap/i);
    studio.preview({ ...studio.snapshot().pending!, x: gate.x, z: gate.z, height: .1 });
    await studio.confirmPlacement({ ...snap, target: { ...gate, x: 0 } });
    expect(studio.snapshot().world).toEqual(before);
    await studio.confirmPlacement(snap);
    expect(studio.snapshot().world.objects.map((o) => o.group)).toEqual([gate.id, gate.id]);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(before);
    await studio.dispose();
});

it.each([true, false])('clears a shared draft only when the room accepts its attached version (%s)', async (accepted) => {
    const studio = await openStudio();
    const target = createObject(studio.snapshot().world, 'base', { x: 2, z: 2 });
    const world = { ...studio.snapshot().world, id: 'shared', objects: [target] };
    const report = await joinRoom(studio, world);
    studio.create();
    studio.beginPlacement('new');
    studio.preview({ ...studio.snapshot().pending!, x: 2, z: 2, height: .1 });
    const draft = studio.snapshot().draft;
    await studio.confirmPlacement({ target, face: 'Top', across: 0, along: 0 });
    expect(studio.snapshot().world.objects.map((o) => o.group)).toEqual(['base', 'base']);
    expect(studio.snapshot().draft).toEqual(draft);
    report({ world: structuredClone(accepted ? studio.snapshot().world : world), resetHistory: true });
    expect(studio.snapshot().draft).toEqual(accepted ? undefined : draft);
    await studio.dispose();
});

it('undoes a personal build while retaining a different creation added by a friend', async () => {
    const studio = await openStudio();
    const world = studio.snapshot().world;
    const report = await joinRoom(studio, world);
    studio.mode('Build');
    const mine = createObject(world, 'mine', { x: -5, z: 4 });
    const theirs = createObject(world, 'theirs', { x: 5, z: 4 });
    expect(studio.commit({ ...world, objects: [mine] })).toBe(true);
    report({ world: { ...world, objects: [mine, theirs] }, resetHistory: false });
    studio.history(false);
    expect(studio.snapshot().world.objects).toEqual([theirs]);
    report({ world: { ...world, objects: [theirs], name: 'Renamed' }, resetHistory: false });
    studio.history(true);
    expect(studio.snapshot().world.name).toBe('Renamed');
    expect(studio.snapshot().world.objects).toEqual([mine, theirs]);
    await studio.dispose();
});

it('refuses personal undo after a friend repaints the same pixel and sends no replacement', async () => {
    const studio = await openStudio();
    const world = studio.snapshot().world;
    const proposals: FjordWorld[] = [];
    const report = await joinRoom(studio, world, { leases: leaseSession(), edit: (proposal) => proposals.push(proposal) });
    const painted = (ink: number) => ({ ...world.sketch, grid: world.sketch.grid.map((v, i) => i === 1 ? ink : v) });
    studio.paint(painted(2));
    report({ world: { ...world, sketch: painted(3) }, resetHistory: false });
    studio.history(false);
    expect(studio.sketch.grid[1]).toBe(3);
    expect(proposals.map((proposal) => proposal.sketch.grid[1])).toEqual([2]);
    expect(studio.snapshot().notice).toMatch(/another player/i);
    expect(studio.canRedo).toBe(false);
    await studio.dispose();
});

it('leaves a friend’s fresh stroke alone when it returns a pixel to my old colour', async () => {
    const studio = await openStudio();
    const world = studio.snapshot().world;
    const report = await joinRoom(studio, world);
    const painted = (ink: number) => ({ ...world.sketch, grid: world.sketch.grid.map((v, i) => i === 1 ? ink : v) });
    studio.paint(painted(2));
    report({ world: { ...world, sketch: painted(3) }, resetHistory: false });
    report({ world: { ...world, sketch: painted(2) }, resetHistory: false });
    studio.history(false);
    expect(studio.sketch.grid[1]).toBe(2);
    expect(studio.canRedo).toBe(false);
    await studio.dispose();
});

it('prevents queuing more changes behind a submitted workshop draft until the owner replies', async () => {
    const studio = await openStudio();
    const gate = createObject(studio.snapshot().world, 'gate', { x: 3, z: 2 });
    const world = { ...createWorld('shared'), objects: [gate] };
    const proposals: FjordWorld[] = [];
    const report = await joinRoom(studio, world, { leases: leaseSession(), edit: (proposal) => proposals.push(proposal) });
    studio.select(gate.id);
    await studio.editCreation();
    studio.update({ ...gate, name: 'Revised' });
    studio.applyChanges();
    expect.soft(studio.canUndo).toBe(false);
    studio.history(false);
    expect.soft(studio.commit({ ...studio.snapshot().world, name: 'More' })).toBe(false);
    expect(proposals.map((proposal) => [proposal.name, proposal.objects[0].name])).toEqual([[world.name, 'Revised']]);
    report({ world, resetHistory: true, notice: 'Returned' });
    expect(studio.commit({ ...world, name: 'More' })).toBe(true);
    await studio.dispose();
});

it('retries a failed room copy without leaving or overwriting the private slot', async () => {
    const write = vi.fn();
    const studio = await openStudio(write);
    const original = studio.snapshot().world;
    await joinRoom(studio, createWorld('shared'));
    write.mockImplementationOnce(() => {
        throw new Error('quota');
    });
    await studio.saveRoomCopy();
    expect(studio.roomCopyStatus).toBe('Retry');
    expect(studio.room).toBeDefined();
    await studio.saveRoomCopy();
    expect(studio.roomCopyStatus).toBe('Saved');
    await studio.leave();
    expect(studio.snapshot().world).toBe(original);
    expect(studio.snapshot().worlds).toHaveLength(2);
    await studio.dispose();
});

it('keeps one detached project per accepted room revision through concurrent save and leave', async () => {
    const studio = await openStudio();
    const original = studio.snapshot().world;
    const item = { ...createObject(original, 'boat', { x: 5, z: 2 }), libraryVersion: 'private' };
    const shared = { ...createWorld('shared'), objects: [item] };
    await joinRoom(studio, shared);
    await Promise.all([studio.saveRoomCopy(), studio.saveRoomCopy()]);
    expect(studio.roomCopyStatus).toBe('Saved');
    await studio.saveRoomCopy();
    expect(studio.snapshot().world).toBe(shared);
    expect(item.libraryVersion).toBe('private');
    await studio.leave();
    expect(studio.snapshot().world).toBe(original);
    expect(studio.snapshot().worlds).toHaveLength(2);
    const copy = studio.snapshot().worlds.find((world) => world.id !== original.id)!;
    expect(copy.id).not.toBe(shared.id);
    expect(copy.objects[0].libraryVersion).toBeUndefined();
    await studio.files.switchWorld(copy.id);
    expect(studio.snapshot().world).toEqual(copy);
    await studio.dispose();
});

it('keeps a second copy of what was drawn since the first and is not confirmed yet', async () => {
    const studio = await openStudio();
    await joinRoom(studio, createWorld('shared'));
    await studio.saveRoomCopy();
    const { room } = studio;
    Object.assign(room!, { world: { ...room!.head.world, name: 'Drawn since' }, edits: { edit: vi.fn(), saving: true } });
    expect(studio.roomCopyStatus).toBe('Available');
    await studio.saveRoomCopy();
    expect(studio.roomCopyStatus).toBe('Saved');
    await studio.leave();
    expect(studio.snapshot().worlds.at(-1)?.name).toContain('Drawn since');
    await studio.dispose();
});

it('can leave while a project is saving without losing either local project', async () => {
    const studio = await openStudio();
    const original = studio.snapshot().world;
    await joinRoom(studio, createWorld('shared'));
    const saving = studio.saveRoomCopy();
    expect(studio.roomCopyStatus).toBe('Saving');
    await Promise.all([studio.leave(), saving]);
    expect(studio.snapshot().world).toBe(original);
    expect(studio.snapshot().worlds).toHaveLength(2);
    await studio.dispose();
});
