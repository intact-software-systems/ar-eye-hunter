import {
    expect,
    it,
    vi
} from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { bridgeTerrain, brokenBridge } from '../../../../apps/fjordfall/src/games/broken-bridge.ts';
import { keepCrossing } from '../../../../apps/fjordfall/src/games/keep-crossing.tsx';
import { proposedCrossing } from '../../../../apps/fjordfall/src/games/kept-crossing.ts';
import { RoomSession } from '../../../../apps/fjordfall/src/multiplayer/room-session.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { validWorkspace, type WorkspaceSlot } from '../../../../apps/fjordfall/src/world/storage/workspace-slot.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { Workspaces } from '../../../../apps/fjordfall/src/world/workspaces.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

const openSession = vi.hoisted(() => vi.fn());
vi.mock('../../../../apps/fjordfall/src/multiplayer/room-session.ts', () => ({ RoomSession: { open: openSession } }));

class Device {
    library!: WorldLibrary;
    readonly worlds = new Map<string, WorldSlot>();
    readonly workspaces = new Map<string, WorkspaceSlot>();
    full = false;
    draftOnly = false;
    writing?: Promise<void>;
    private sequence = 0;
    async open() {
        const nextId = () => String(++this.sequence);
        const library = new WorldLibrary({
            nextId,
            now: () => 1,
            exclusive: (operation) => operation(),
            open: async () => ({
                get: async (id) => this.worlds.get(id),
                set: async (id, slot) => {
                    this.worlds.set(id, slot);
                },
                getAll: async () => [...this.worlds.values()],
                close: async () => true
            }),
            openWorkspaces: async () => ({
                get: async (id) => this.workspaces.get(id),
                set: async (id, slot) => {
                    if (this.full) {
                        throw new Error('Quota exceeded');
                    }
                    if (this.draftOnly && slot.drawingHistory) {
                        throw new DOMException('Storage full', 'QuotaExceededError');
                    }
                    await this.writing;
                    this.workspaces.set(id, structuredClone(slot));
                },
                close: async () => true
            })
        });
        this.library = library;
        const studio = new Studio({ library, nextId });
        await studio.files.start();
        return studio;
    }
    async startDraft() {
        const studio = await this.open();
        studio.paint(createTrout());
        await studio.files.save();
        studio.drawTool('Brush');
        studio.ink(7);
        studio.create();
        studio.ink(12);
        studio.tool('Paint');
        studio.paint({ ...studio.sketch, depth: 3 });
        return studio;
    }
    async linkedDraft() {
        const studio = await this.startDraft();
        studio.beginPlacement('new');
        studio.place();
        const target = studio.selection!;
        studio.mode('Draw');
        studio.paint(createTrout());
        await studio.files.save();
        studio.create();
        expect(studio.update({
            ...studio.selection!,
            name: 'Button',
            rules: [{ id: 'open', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: target.id }] }]
        })).toBe(true);
        return { studio, target };
    }
}

async function visitBridge(work: 'placement' | 'parked' | 'edit' | 'finished') {
    const device = new Device();
    const studio = await device.startDraft();
    const ride = studio.selection!;
    studio.mode('Build');
    studio.commit({ ...studio.snapshot().world, terrain: bridgeTerrain() });
    studio.beginPlacement('new');
    studio.preview({ ...studio.snapshot().pending!, x: work === 'parked' ? 6 : 5 });
    if (work === 'parked') {
        studio.mode('Draw');
    }
    else if (work !== 'placement') {
        studio.place();
    }
    if (work === 'edit') {
        studio.editCreation();
        studio.update({ ...studio.selection!, name: 'Unfinished trout' });
    }
    await studio.files.save();
    const before = studio.snapshot();
    const adventure = brokenBridge(device.library.create(), ride);
    await studio.files.switchWorld(adventure);
    studio.mode('Play');
    await expect.poll(() => studio.snapshot().draftSaving).toBe(false);
    expect(studio.snapshot().world).toEqual(adventure);
    const home = before.world;
    const span = proposedCrossing(home);
    expect(span).toBeDefined();
    await keepCrossing(studio, { home, span });
    return { studio, before };
}

it('keeps a crossing in the chosen home as one reversible Build edit', async () => {
    const { studio, before } = await visitBridge('finished');
    const { mode, world } = studio.snapshot();
    expect(mode).toBe('Build');
    expect(world.id).toBe(before.world.id);
    expect(terrainCell(world.terrain!, { x: 0, y: -1, z: 0 })).toBe('Wood');
    studio.history(false);
    expect(studio.snapshot().world).toEqual(before.world);
    await studio.dispose();
});

it.each(['placement', 'edit'] as const)('keeps an unfinished %s intact instead of applying a crossing', async (work) => {
    const { studio, before } = await visitBridge(work);
    expect(work === 'placement' ? before.pending : before.editing).toBeDefined();
    const restored = studio.snapshot();
    expect(restored.mode).toBe(before.mode);
    expect(restored.pending).toEqual(before.pending);
    expect(restored.editing).toEqual(before.editing);
    expect(restored.draft).toEqual(before.draft);
    expect(restored.world).toEqual(before.world);
    expect(restored.notice).toContain('No bridge was added');
    await studio.dispose();
});

it('keeps a parked Build placement when the crossing target was last in Draw', async () => {
    const { studio, before } = await visitBridge('parked');
    expect(before.mode).toBe('Draw');
    expect(before.pending).toBeUndefined();
    const restored = studio.snapshot();
    expect(restored.mode).toBe('Build');
    expect(restored.pending).toMatchObject({ x: 6 });
    expect(restored.world).toEqual(before.world);
    expect(restored.notice).toContain('No bridge was added');
    await studio.dispose();
});

it('reloads an isolated edit and restores the separate drawn creation when cancelled', async () => {
    const device = new Device();
    const { studio, target } = await device.linkedDraft();
    const draft = studio.selection;
    studio.mode('Build');
    studio.editCreation();
    studio.update({ ...studio.selection!, name: 'Edited fish' });
    await studio.dispose();
    const restored = await device.open();
    expect(restored.snapshot()).toMatchObject({ mode: 'Create', editing: target });
    expect(restored.selection?.name).toBe('Edited fish');
    restored.cancelEdit();
    expect(restored.selection).toEqual(target);
    expect(restored.snapshot().world.objects).toEqual([target]);
    restored.mode('Create');
    expect(restored.selection).toEqual(draft);
    await restored.dispose();
});

it('restores a pending elevated transform and preserves it through editing and apply', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    studio.beginPlacement('new');
    studio.preview({ ...studio.snapshot().pending!, x: 5, height: 2, turns: 1 });
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().pending).toMatchObject({ height: 2, turns: 1 });
    expect(reopened.snapshot().invalid).toBe('');
    reopened.place();
    const original = reopened.selection!;
    reopened.editCreation();
    reopened.update({ ...reopened.selection!, height: 0, turns: 0, name: 'Cloud fish' });
    reopened.applyChanges();
    expect(reopened.selection).toEqual({ ...original, name: 'Cloud fish' });
    await reopened.dispose();
});

it('keeps drawing undo separate from an applied edit to another creation', async () => {
    const device = new Device();
    const { studio, target } = await device.linkedDraft();
    const draft = studio.selection;
    studio.mode('Build');
    studio.editCreation();
    studio.update({ ...target, name: 'Edited fish' });
    studio.applyChanges();
    expect(studio.selection?.name).toEqual('Edited fish');
    studio.mode('Create');
    expect(studio.selection).toEqual(draft);
    studio.history(false);
    expect(studio.selection?.rules).toEqual([]);
    studio.history(true);
    expect(studio.selection).toEqual(draft);
    await studio.dispose();
    const restored = await device.open();
    expect(restored.selection).toEqual(draft);
    expect(restored.snapshot().world.objects[0].name).toEqual('Edited fish');
    await restored.dispose();
});

it('restores an entire pending library collection across tabs and reload', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const a = { ...studio.selection!, id: 'a', x: 0, z: 0, group: 'a' };
    const b = { ...a, id: 'b', x: 6 };
    studio.beginCollection([b, a]);
    studio.preview(studio.snapshot().pending!, { missingSurface: 'Water' });
    studio.placeAt({ x: 1, z: 2 });
    studio.mode('Draw');
    await studio.dispose();
    const restored = await device.open();
    restored.mode('Build');
    expect(restored.snapshot().pending).toMatchObject({ id: 'a', x: 1, z: 2 });
    expect(restored.snapshot().companions).toMatchObject([{ id: 'b', x: 7, z: 2 }]);
    restored.place();
    expect(restored.snapshot().world.objects).toHaveLength(0);
    restored.preview(restored.snapshot().pending!, { missingSurface: undefined });
    restored.place();
    expect(restored.snapshot().world.objects.map((item) => item.id)).toEqual(['a', 'b']);
    expect(restored.snapshot().draft).toBeDefined();
    restored.beginPlacement('move');
    restored.placeAt({ x: 3, z: 3 });
    await restored.dispose();
    const moved = await device.open();
    expect(moved.snapshot().companions).toMatchObject([{ id: 'b', x: 9, z: 3 }]);
    moved.place();
    expect(moved.snapshot().world.objects.map((item) => item.x)).toEqual([3, 9]);
    await moved.dispose();
});

it('drops hidden companions when placing a separate draft', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const draft = studio.selection!;
    const a = { ...draft, id: 'a', x: 0, z: 0, group: 'a' };
    const b = { ...a, id: 'b', x: 6 };
    studio.beginCollection([a, b]);
    studio.mode('Create');
    studio.beginPlacement('new');
    expect(studio.snapshot().companions).toBeUndefined();
    studio.place();
    expect(studio.snapshot().world.objects).toEqual([draft]);
    await studio.dispose();
});

it('rejects a persisted group move that lost a companion before reload', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const a = { ...studio.selection!, id: 'a', x: 0, z: 0, group: 'a' };
    const b = { ...a, id: 'b', x: 6 };
    studio.beginCollection([a, b, { ...a, id: 'c', x: -6 }]);
    studio.place();
    studio.beginPlacement('move');
    studio.placeAt({ x: 1, z: 2 });
    const id = studio.snapshot().world.id;
    await studio.dispose();
    const slot = device.workspaces.get(id)!;
    expect(slot.companions).toHaveLength(2);
    device.workspaces.set(id, { ...slot, companions: [b] });
    const reopened = await device.open();
    expect(reopened.snapshot().pending).toBeUndefined();
    expect(reopened.snapshot().draftNotice).toMatch(/invalid/i);
    expect(reopened.snapshot().world.objects.map((item) => item.x)).toEqual([0, 6, -6]);
    await reopened.dispose();
});

it('rejects a saved collection whose anchor impersonates a private draft', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const draft = studio.selection!;
    const id = studio.snapshot().world.id;
    await studio.dispose();
    const slot = device.workspaces.get(id)!;
    const anchor = { ...draft, name: 'Other item', group: draft.id };
    const companions = [{ ...anchor, id: 'copy', x: 6 }];
    device.workspaces.set(id, { ...slot, mode: 'Build', placement: 'copy', pending: anchor, companions });
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toMatch(/invalid/i);
    expect(reopened.snapshot().pending).toBeUndefined();
    await reopened.dispose();
});

it('restores a library copy started from Create with the previous Build selection', async () => {
    const device = new Device();
    const { studio, target } = await device.linkedDraft();
    const draft = studio.selection;
    studio.beginCopy({ ...target, id: 'copy' });
    studio.placeAt({ x: 3, z: 1 });
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot()).toMatchObject({
        mode: 'Build',
        placement: 'copy',
        selected: target.id,
        pending: { id: 'copy', x: 3, z: 1 }
    });
    expect(reopened.snapshot().draft).toEqual(draft);
    reopened.place();
    expect(reopened.selection?.id).toBe('copy');
    await reopened.dispose();
});

it('keeps a pending library copy separate when editing the draft and reloading', async () => {
    const device = new Device();
    const { studio, target } = await device.linkedDraft();
    studio.beginCopy({ ...target, id: 'copy' });
    studio.placeAt({ x: 3, z: 1 });
    studio.mode('Create');
    studio.update({ ...studio.selection!, name: 'Gate opener' });
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.selection?.name).toBe('Gate opener');
    reopened.mode('Build');
    expect(reopened.snapshot().pending).toMatchObject({ id: 'copy', x: 3, z: 1, name: target.name });
    await reopened.dispose();
});

it.each(['delete', 'undo', 'replace'])('protects a draft link when a world change would remove its target via %s', async (action) => {
    const device = new Device();
    const { studio, target } = await device.linkedDraft();
    const draft = studio.selection;
    studio.mode('Build');
    expect(studio.selection?.id).toBe(target.id);
    if (action === 'delete') {
        studio.remove();
    }
    else if (action === 'undo') {
        studio.history(false);
    }
    else {
        studio.commit({ ...studio.snapshot().world, objects: [] });
    }
    expect(studio.snapshot().notice).toMatch(/draft.*Create/i);
    expect(studio.snapshot().world.objects).toEqual([target]);
    expect(studio.canUndo).toBe(true);
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toBe('');
    reopened.mode('Create');
    expect(reopened.selection).toEqual(draft);
    await reopened.dispose();
});

it('leaves draft undo available until its deleted target is restored', async () => {
    const device = new Device();
    const { studio, target } = await device.linkedDraft();
    const linked = studio.selection;
    studio.update({ ...studio.selection!, rules: [] });
    studio.mode('Build');
    studio.remove();
    expect(studio.snapshot().world.objects).toHaveLength(0);
    studio.mode('Create');
    studio.history(false);
    expect(studio.selection?.rules).toEqual([]);
    expect(studio.snapshot().notice).toMatch(/draft/i);
    studio.mode('Build');
    studio.history(false);
    expect(studio.snapshot().world.objects).toEqual([target]);
    studio.mode('Create');
    studio.history(false);
    expect(studio.selection).toEqual(linked);
    await studio.dispose();
});

it('reopens a private draft, pending placement and independent tools without changing the saved world', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const world = studio.snapshot().world;
    const draft = studio.selection;
    studio.beginPlacement('new');
    studio.placeAt({ x: 2, z: 3 });
    await studio.dispose();
    expect(device.worlds.get(world.id)?.world).toEqual(world);
    const reopened = await device.open();
    expect(reopened.snapshot()).toMatchObject({ mode: 'Build', tool: 'Move', pending: { x: 2, z: 3 } });
    reopened.cancelPlacement();
    expect(reopened.snapshot()).toMatchObject({ mode: 'Create', ink: 12, tool: 'Paint' });
    expect(reopened.selection).toEqual(draft);
    reopened.mode('Draw');
    expect(reopened.snapshot()).toMatchObject({ ink: 7, drawTool: 'Brush' });
    reopened.mode('Create');
    await reopened.files.newWorld();
    expect(reopened.snapshot().draft).toBeUndefined();
    await reopened.files.switchWorld(world.id);
    expect(reopened.snapshot()).toMatchObject({ mode: 'Create', draft });
    await reopened.dispose();
});

it('preserves depth changed while placing and uses the latest private edit at the pending location', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    studio.beginPlacement('new');
    studio.placeAt({ x: 3, z: 2 });
    const pending = studio.snapshot().pending!;
    studio.preview({ ...pending, sketch: { ...pending.sketch, depth: 7 } });
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().pending?.sketch.depth).toBe(7);
    reopened.mode('Create');
    expect(reopened.sketch.depth).toBe(7);
    reopened.update({ ...reopened.selection!, name: 'Cutter' });
    reopened.beginPlacement('new');
    expect(reopened.snapshot().pending).toMatchObject({ name: 'Cutter', x: 3, z: 2 });
    await reopened.dispose();
});

it('keeps a replacement drawing safe when reloading with a hidden stale placement', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    studio.beginPlacement('new');
    studio.mode('Draw');
    const replacement = { ...studio.sketch, depth: 2 };
    studio.paint(replacement);
    await studio.files.save();
    await studio.dispose();
    const reopened = await device.open();
    reopened.mode('Build');
    reopened.place();
    expect(reopened.snapshot().world.objects).toHaveLength(0);
    expect(reopened.snapshot().world.sketch).toEqual(replacement);
    expect(reopened.snapshot().notice).toContain('changed');
    await reopened.dispose();
});

it('saves the last editing workspace if Play starts before the world write finishes', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    studio.mode('Draw');
    studio.paint({ ...studio.sketch, depth: 7 });
    studio.mode('Play');
    await expect.poll(() => studio.snapshot().status).toBe('Saved');
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toBe('');
    expect(reopened.snapshot().mode).toBe('Draw');
    expect(reopened.snapshot().draft?.sketch.depth).toBe(3);
    await reopened.dispose();
});

it('settles an in-flight private save even when the player is in a room', async () => {
    const device = new Device();
    const ready = Promise.withResolvers<void>();
    device.writing = ready.promise;
    const studio = await device.startDraft();
    expect(studio.snapshot().draftSaving).toBe(true);
    openSession.mockResolvedValueOnce({
        head: { world: studio.snapshot().world },
        attach: () => {},
        close: async () => {}
    });
    await studio.join((local) => RoomSession.open({ username: 'guest', password: '', register: false, roomId: 'cove' }, local));
    expect(studio.snapshot().draft).toBeUndefined();
    studio.create();
    studio.paint({ ...studio.sketch, depth: 2 });
    ready.resolve();
    expect((await studio.files.readWorkingDrafts([])).drafts).toEqual([]);
    await expect.poll(() => device.workspaces.get(studio.snapshot().world.id)?.draft?.sketch.depth).toBe(3);
    await studio.leave();
    expect(studio.snapshot().draftSaving).toBe(false);
    expect(studio.snapshot().mode).toBe('Create');
    expect(studio.sketch.depth).toBe(3);
    await studio.dispose();
});

it('finishes saving the selected creation when closing immediately after Place', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    studio.beginPlacement('new');
    const id = studio.snapshot().pending!.id;
    studio.place();
    expect(studio.selection?.id).toBe(id);
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toBe('');
    expect(reopened.selection?.id).toBe(id);
    expect(reopened.snapshot().pending).toBeUndefined();
    expect(reopened.snapshot().draft).toBeUndefined();
    await reopened.dispose();
});

it('preserves a good draft on quota failure and reports a failed save', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    await studio.dispose();
    const reopened = await device.open();
    device.full = true;
    reopened.ink(24);
    await expect.poll(() => reopened.snapshot().draftNotice).toContain('save');
    await reopened.dispose();
    const recovered = await device.open();
    expect(recovered.snapshot().ink).toBe(12);
    await recovered.dispose();
});

it('never overwrites another tab’s newer workspace', async () => {
    const device = new Device();
    const first = await device.startDraft();
    await first.dispose();
    const older = await device.open();
    const newer = await device.open();
    newer.ink(15);
    await newer.dispose();
    older.ink(16);
    await expect.poll(() => older.snapshot().draftNotice).toContain('another tab');
    await older.dispose();
    const final = await device.open();
    expect(final.snapshot().ink).toBe(15);
    await final.dispose();
});

it('refuses a stale drawing save before it can invalidate a newer private draft', async () => {
    const device = new Device();
    const first = await device.startDraft();
    const source = first.snapshot().world;
    await first.dispose();
    const older = await device.open();
    const newer = await device.open();
    newer.update({ ...newer.selection!, name: 'Lifeboat' });
    await newer.dispose();
    older.mode('Draw');
    older.paint({ ...older.sketch, depth: 8 });
    await expect.poll(() => older.snapshot().status).not.toBe('Saving');
    expect(older.snapshot().status).toBe('Conflict');
    await older.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().world).toEqual(source);
    expect(reopened.snapshot().draftNotice).toBe('');
    expect(reopened.selection?.name).toBe('Lifeboat');
    await reopened.dispose();
});

it('keeps a direct placement from Draw bound to a recoverable draft', async () => {
    const device = new Device();
    const studio = await device.open();
    studio.paint(createTrout());
    await studio.files.save();
    studio.beginPlacement('new');
    const pending = studio.snapshot().pending!;
    expect(pending).toBeDefined();
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().pending?.id).toBe(pending.id);
    reopened.cancelPlacement();
    expect(reopened.selection?.id).toBe(pending.id);
    await reopened.dispose();
});

it('rejects a different pending creation before it can consume the source drawing', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const world = studio.snapshot().world;
    studio.beginPlacement('new');
    await studio.dispose();
    const slot = device.workspaces.get(world.id)!;
    const corrupt = { ...slot, pending: { ...slot.pending!, id: 'other', name: 'Other item' } };
    device.workspaces.set(world.id, corrupt);
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toContain('Invalid');
    expect(reopened.snapshot().pending).toBeUndefined();
    reopened.place();
    expect(reopened.snapshot().world).toEqual(world);
    await reopened.dispose();
    expect(device.workspaces.get(world.id)).toEqual(corrupt);
});

it('saves world edits without replacing an invalid workspace', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const id = studio.snapshot().world.id;
    await studio.dispose();
    const corrupt = { ...device.workspaces.get(id)!, drawInk: -1 };
    device.workspaces.set(id, corrupt);
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toContain('Invalid');
    reopened.paint({ ...reopened.sketch, depth: 4 });
    await expect.poll(() => reopened.snapshot().status).not.toBe('Saving');
    expect(reopened.snapshot().status).toBe('Saved');
    await reopened.dispose();
    expect(device.worlds.get(id)?.world.sketch.depth).toBe(4);
    expect(device.workspaces.get(id)).toEqual(corrupt);
});

it.each(['new', 'collection'])('recovers only a matching draft after a failed workspace write during %s placement', async (kind) => {
    const device = new Device();
    const studio = await device.startDraft();
    const draft = studio.selection!;
    if (kind === 'new') {
        studio.beginPlacement('new');
    }
    else {
        studio.beginCollection([{ ...draft, id: 'a' }, { ...draft, id: 'b', x: 6 }]);
    }
    await expect.poll(() => studio.snapshot().draftSaving).toBe(false);
    device.full = true;
    studio.commit({ ...studio.snapshot().world, name: 'Harbour' });
    await expect.poll(() => studio.snapshot().draftNotice).toContain('save');
    await studio.dispose();
    device.full = false;
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toContain('Recovered');
    expect(reopened.snapshot().world.name).toBe('Harbour');
    reopened.mode('Build');
    expect(reopened.snapshot().companions).toBeUndefined();
    reopened.mode('Create');
    expect(reopened.snapshot().pending).toBeUndefined();
    expect(reopened.selection).toEqual(draft);
    reopened.update({ ...draft, name: 'Boat' });
    await reopened.dispose();
    const final = await device.open();
    expect(final.snapshot().draftNotice).toBe('');
    expect(final.selection?.name).toBe('Boat');
    await final.dispose();
});

it('does not recover a stale draft when the newer world has a different source sketch', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    studio.mode('Draw');
    await expect.poll(() => studio.snapshot().draftSaving).toBe(false);
    device.full = true;
    studio.paint({ ...studio.sketch, depth: 7 });
    await expect.poll(() => studio.snapshot().draftNotice).toContain('save');
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toContain('outdated');
    expect(reopened.snapshot().draft).toBeUndefined();
    expect(reopened.sketch.depth).toBe(7);
    const source = reopened.snapshot().world.id;
    await reopened.files.newWorld();
    expect(reopened.snapshot().world.id).not.toBe(source);
    await reopened.dispose();
});

it('rejects and preserves malformed and stale workspace slots', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const id = studio.snapshot().world.id;
    await studio.dispose();
    const slot = device.workspaces.get(id)!;
    expect(slot).toBeDefined();
    for (const rejected of [{ ...slot, drawInk: -1 }, { ...slot, worldId: 'other' }, { ...slot, savedAt: slot.savedAt + 1 }]) {
        device.workspaces.set(id, rejected);
        const reopened = await device.open();
        expect(reopened.snapshot().draftNotice).toBeTruthy();
        expect(reopened.snapshot().draft).toBeUndefined();
        reopened.ink(11);
        await reopened.dispose();
        expect(device.workspaces.get(id)).toEqual(rejected);
    }
});

it('restores the brush, size and mirror plane with a private creation', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    studio.tool('Paint');
    studio.brush({ shape: 'Line', size: 5, mirror: 'Height', strength: 2 });
    await studio.dispose();
    const restored = await device.open();
    expect(restored.snapshot().brush).toEqual({ shape: 'Line', size: 5, mirror: 'Height', strength: 2 });
    await restored.dispose();
});

it('opens a saved brush without strength at one block and rejects an unsafe strength', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const id = studio.snapshot().world.id;
    await studio.dispose();
    const old = { ...device.workspaces.get(id)!, brush: { shape: 'Brush', size: 3, mirror: 'Off' } as const };
    device.workspaces.set(id, old);
    const restored = await device.open();
    expect(restored.snapshot().brush).toEqual({ ...old.brush, strength: 1 });
    await restored.dispose();
    device.workspaces.set(id, { ...old, brush: { ...old.brush, strength: 99 } });
    const invalid = await device.open();
    expect(invalid.snapshot().draftNotice).toMatch(/invalid/i);
    await invalid.dispose();
});

it('never restores a cutting stroke under the Paint tool', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const id = studio.snapshot().world.id;
    await studio.dispose();
    const slot = device.workspaces.get(id)!;
    device.workspaces.set(id, { ...slot, createTool: 'Paint', brush: { shape: 'Carve', size: 5, strength: 2, mirror: 'Width' } });
    const restored = await device.open();
    expect(restored.snapshot().tool).toBe('Paint');
    expect(restored.snapshot().brush).toEqual({ shape: 'Brush', size: 5, strength: 2, mirror: 'Width' });
    await restored.dispose();
});

async function portalPair(device: Device) {
    const studio = await device.startDraft();
    const destination = studio.snapshot().world.id;
    const draft = studio.selection;
    await expect.poll(() => studio.snapshot().draftSaving).toBe(false);
    await studio.files.newWorld();
    studio.paint(createTrout());
    await studio.files.save();
    studio.create();
    studio.beginPlacement('new');
    studio.place();
    const source = studio.snapshot().world.id;
    const gate = studio.selection!.id;
    await expect.poll(() => studio.snapshot().status).toBe('Saved');
    studio.linkPortal(gate, destination);
    await expect.poll(() => studio.snapshot().draftSaving).toBe(false);
    return { studio, source, destination, gate, draft };
}
it('persists a world portal privately, enters Play across worlds and restores the destination draft on return', async () => {
    const device = new Device();
    const { studio, source, destination, gate, draft } = await portalPair(device);
    expect(JSON.stringify(studio.snapshot().world)).not.toContain('"portals"');
    await studio.dispose();
    const restored = await device.open();
    expect(restored.snapshot().portals).toEqual([{ object: gate, world: destination }]);
    restored.mode('Play');
    await restored.travel(gate);
    expect(restored.snapshot()).toMatchObject({ world: { id: destination }, mode: 'Play', draft, returnWorld: source });
    await restored.travel();
    expect(restored.snapshot().returnWorld).toBeUndefined();
    expect(restored.snapshot()).toMatchObject({ world: { id: source }, mode: 'Play' });
    restored.mode('Build');
    restored.linkPortal(gate, '');
    await restored.dispose();
    expect(device.workspaces.get(source)?.portals ?? []).toEqual([]);
});
it('keeps the active world when a world portal is invalid, missing or used outside Play', async () => {
    const device = new Device();
    const { studio, source, destination, gate } = await portalPair(device);
    studio.linkPortal(gate, source);
    studio.linkPortal('missing', destination);
    await studio.travel(gate);
    expect(studio.snapshot()).toMatchObject({ world: { id: source }, mode: 'Build', portals: [{ object: gate, world: destination }] });
    device.worlds.delete(destination);
    studio.mode('Play');
    await studio.travel(gate);
    expect(studio.snapshot()).toMatchObject({ world: { id: source }, mode: 'Play', busy: false });
    expect(studio.snapshot().notice).toContain('Cannot open');
    await studio.dispose();
});

it('forgets the world portal return route on a normal project switch', async () => {
    const { studio, gate } = await portalPair(new Device());
    studio.mode('Play');
    await studio.travel(gate);
    expect(studio.snapshot().returnWorld).toBeTruthy();
    studio.mode('Build');
    await studio.files.newWorld();
    expect(studio.snapshot().returnWorld).toBeUndefined();
    await studio.dispose();
});

it('stays at the world portal if the destination workspace needs recovery', async () => {
    const device = new Device();
    const { studio, gate, source, destination } = await portalPair(device);
    const corrupt = { ...device.workspaces.get(destination)!, drawInk: -1 };
    device.workspaces.set(destination, corrupt);
    studio.mode('Play');
    await studio.travel(gate);
    expect(studio.snapshot()).toMatchObject({ mode: 'Play', busy: false, world: { id: source } });
    expect(studio.snapshot().notice).toContain('Open it from Worlds');
    expect(device.workspaces.get(destination)).toEqual(corrupt);
    await studio.dispose();
});

it('restores both sides of solo Draw history and discards redo after a new stroke', async () => {
    const device = new Device();
    const studio = await device.open();
    const blank = studio.sketch;
    const trout = createTrout();
    studio.paint(trout);
    await studio.files.save();
    const marked = { ...trout, grid: trout.grid.map((ink, i) => i === 0 ? 5 : ink) };
    studio.paint(marked);
    await studio.files.save();
    studio.history(false);
    await studio.files.save();
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.sketch).toEqual(trout);
    expect(reopened.canUndo).toBe(true);
    expect(reopened.canRedo).toBe(true);
    reopened.history(true);
    expect(reopened.sketch).toEqual(marked);
    reopened.history(false);
    reopened.history(false);
    expect(reopened.sketch).toEqual(blank);
    reopened.paint(marked);
    await reopened.files.save();
    await reopened.dispose();
    const last = await device.open();
    expect(last.canRedo).toBe(false);
    last.history(false);
    expect(last.sketch).toEqual(blank);
});

it('keeps Draw undo independent of the restored 3D draft', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    await studio.dispose();
    const reopened = await device.open();
    reopened.mode('Draw');
    reopened.history(false);
    expect(reopened.sketch.grid.some(Boolean)).toBe(false);
    reopened.mode('Create');
    expect(reopened.sketch.depth).toBe(3);
});

it('never carries private drawing edits into or out of a room workspace', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const view = studio.snapshot();
    await studio.dispose();
    const slot = device.workspaces.get(view.world.id)!;
    expect(slot.drawingHistory?.past).toHaveLength(1);
    const room = new Workspaces('room');
    room.restore(view, slot);
    expect(room.drawing.past).toHaveLength(0);
    room.drawing.record({ sketch: view.world.sketch, expected: createTrout() });
    expect(room.snapshot(view)).not.toHaveProperty('drawingHistory');
});

it('does not restore drawing history from a different world revision when recovering a draft', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const id = studio.snapshot().world.id;
    await studio.dispose();
    const slot = device.workspaces.get(id)!;
    expect(slot.drawingHistory).toBeDefined();
    device.workspaces.set(id, { ...slot, savedAt: slot.savedAt - 1 });
    const recovered = await device.open();
    expect(recovered.snapshot().draft).toEqual(slot.draft);
    recovered.mode('Draw');
    expect(recovered.canUndo).toBe(false);
});

it('prioritises the draft and nearest edits when history would overflow the workspace', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const { world } = studio.snapshot();
    await expect.poll(() => studio.snapshot().draftSaving).toBeFalsy();
    const slot = device.workspaces.get(world.id)!;
    const overrides = Object.fromEntries(Array.from({ length: 12000 }, (_, i) => [i, 1]));
    const heavy = { ...createTrout(), overrides };
    const past = [...Array(24).fill(heavy), { ...createTrout(), depth: 4 }];
    const future = [...Array(24).fill(heavy), { ...createTrout(), depth: 7 }];
    const result = await device.library.saveWorkspace(world, { ...slot, drawingHistory: { past, future } });
    expect(result).toBe('');
    const saved = device.workspaces.get(world.id)!;
    expect(validWorkspace(saved, world)).toBe(true);
    expect(saved.draft).toEqual(slot.draft);
    expect(saved.drawingHistory?.past.at(-1)?.depth).toBe(4);
    expect(saved.drawingHistory?.future.at(-1)?.depth).toBe(7);
    expect(saved.drawingHistory!.past.length).toBeLessThan(25);
    expect(past).toHaveLength(25);
});

it('saves the draft without optional history when device quota only fits the draft', async () => {
    const device = new Device();
    device.draftOnly = true;
    const studio = await device.startDraft();
    await studio.dispose();
    const reopened = await device.open();
    expect(reopened.snapshot().draftNotice).toBe('');
    expect(reopened.sketch.depth).toBe(3);
    reopened.mode('Draw');
    expect(reopened.sketch).toEqual(createTrout());
    expect(reopened.canUndo).toBe(false);
});

it('finds only the parked original during a placed edit and waits for a pending workspace save', async () => {
    const device = new Device();
    const { studio } = await device.linkedDraft();
    studio.mode('Build');
    studio.editCreation();
    const writing = Promise.withResolvers<void>();
    device.writing = writing.promise;
    studio.update({ ...studio.selection!, name: 'Placed edit' });
    const reading = studio.files.readWorkingDrafts([]);
    writing.resolve();
    const { drafts: [autosave] } = await reading;
    expect(autosave.world.objects.map((item) => item.name)).toEqual(['Button']);
    expect(studio.selection?.name).toBe('Placed edit');
    studio.cancelEdit();
    studio.mode('Create');
    device.full = true;
    studio.update({ ...studio.selection!, name: 'Repaired' });
    expect((await studio.files.readWorkingDrafts([])).drafts[0].world.name).toBe('Button');
    device.full = false;
    await studio.files.save();
    expect((await studio.files.readWorkingDrafts([])).drafts[0].world.name).toBe('Repaired');
    await studio.dispose();
});

it('skips stale and damaged workspaces without granting permission to overwrite another tab', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const id = studio.snapshot().world.id;
    await studio.dispose();
    const slot = device.workspaces.get(id)!;
    const next = await device.open();
    await next.files.newWorld();
    next.paint(createTrout());
    next.create();
    await next.files.save();
    for (const damaged of [{ savedAt: 0 }, { worldId: 'other' }, { draftSource: null }]) {
        device.workspaces.set(id, { ...slot, ...damaged });
        expect((await next.files.readWorkingDrafts([])).drafts.map((draft) => draft.world.id))
            .toEqual([next.snapshot().world.id]);
    }
    const newer = { ...slot, revision: slot.revision + 1 };
    device.workspaces.set(id, newer);
    expect((await next.files.readWorkingDrafts([])).drafts).toHaveLength(2);
    const conflict = await device.library.saveWorkspace(device.worlds.get(id)!.world, slot);
    expect(conflict).toMatch(/another tab/i);
    expect(device.workspaces.get(id)).toEqual(newer);
    await next.dispose();
});

it('leaves the saved creation unchanged while trying a private model', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    studio.tryObject({ ...studio.selection!, name: 'Private trial' }, 'Try');
    expect(studio.snapshot().mode).toBe('Play');
    const { drafts } = await studio.files.readWorkingDrafts([]);
    expect(drafts.map((entry) => entry.world.name)).toEqual(['Creation 1']);
    studio.finishTest(false);
    expect(studio.selection?.name).toBe('Creation 1');
    await studio.dispose();
});

it('visits the remembered home drawing from a different project without a portal back', async () => {
    const device = new Device();
    const { studio, source, destination, gate } = await portalPair(device);
    await studio.companion.choose({ world: source, object: gate, travelling: false });
    studio.mode('Play');
    await studio.travel(gate);
    expect(studio.snapshot().world.id).toBe(destination);
    await studio.visitCompanionHome();
    expect(studio.snapshot()).toMatchObject({ mode: 'Play', world: { id: source } });
    expect(studio.takeRelease()).toEqual({ visit: gate });
    expect(studio.companion.snapshot().bond?.travelling).toBe(false);
    await studio.dispose();
});

it('keeps unsaved 3D edits through a failed write and adventure launch until retry succeeds', async () => {
    const device = new Device();
    const studio = await device.startDraft();
    const { world } = studio.snapshot();
    await expect.poll(() => studio.snapshot().draftSaving).toBe(false);
    device.full = true;
    studio.update({ ...studio.selection!, name: 'Pearl' });
    expect(studio.snapshot().draftSaving).toBe(true);
    await studio.files.newWorld();
    expect(studio.snapshot().world.id).toBe(world.id);
    await expect.poll(() => studio.snapshot().draftNotice).toContain('save');
    expect(studio.snapshot().status).toBe('Saved');
    const destination = device.library.create();
    await studio.files.switchWorld(destination, { adventure: new AbortController().signal });
    expect(studio.snapshot().world).toEqual(world);
    await studio.files.newWorld();
    expect(studio.selection?.name).toBe('Pearl');
    expect(device.worlds.size).toBe(1);

    device.full = false;
    studio.retryWorkspace();
    await expect.poll(() => studio.snapshot().draftNotice).toBe('');
    await studio.files.newWorld();
    expect(studio.snapshot().world.id).not.toBe(world.id);
    await studio.files.switchWorld(world.id);
    expect(studio.selection?.name).toBe('Pearl');
    await studio.dispose();
});
