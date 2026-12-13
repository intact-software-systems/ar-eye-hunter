import {
    expect,
    it,
    vi
} from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { RoomSession } from '../../../../apps/fjordfall/src/multiplayer/room-session.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import type { WorkspaceSlot } from '../../../../apps/fjordfall/src/world/workspace-slot.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

const openSession = vi.hoisted(() => vi.fn());
vi.mock('../../../../apps/fjordfall/src/multiplayer/room-session.ts', () => ({ RoomSession: { open: openSession } }));

class Device {
    readonly worlds = new Map<string, WorldSlot>();
    readonly workspaces = new Map<string, WorkspaceSlot>();
    full = false;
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
                    await this.writing;
                    this.workspaces.set(id, structuredClone(slot));
                },
                close: async () => true
            })
        });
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
}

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
