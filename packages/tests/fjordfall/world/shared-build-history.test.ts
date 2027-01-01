import {
    expect,
    it,
    vi
} from 'vitest';

import { finishSculpting, startSculpting } from '../../../../apps/fjordfall/src/controls/sculpt-gesture.ts';
import { RoomEdits, type RoomChange } from '../../../../apps/fjordfall/src/multiplayer/publication/room-edits.ts';
import type { Proposal, Revision } from '../../../../apps/fjordfall/src/multiplayer/room-document.ts';
import { RoomSession } from '../../../../apps/fjordfall/src/multiplayer/room-session.ts';
import {
    createObject,
    createWorld,
    type FjordWorld
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

const openRoom = vi.hoisted(() => vi.fn());
vi.mock('../../../../apps/fjordfall/src/multiplayer/room-session.ts', () => ({ RoomSession: { open: openRoom } }));

const blank = createWorld('cove');
const drawing = { ...blank, sketch: { ...blank.sketch, grid: blank.sketch.grid.map((_, index) => Number(index < 2)) } };
const fish = createObject(drawing, 'fish', { x: 0, z: 2 });
const original = { ...blank, objects: [fish] };

function paintedBlocks(overrides: Record<number, number>) {
    return { ...original, objects: [{ ...fish, sketch: { ...fish.sketch, overrides } }] };
}

class TestRoom {
    readonly leases = { list: [] };
    get world() {
        return this.edits.shown;
    }
    head: Revision = { world: original, revision: 1, author: 'seed' };
    readonly proposals: Proposal[] = [];
    private changed?: (change: RoomChange) => void;
    readonly edits = new RoomEdits(() => this.head, async (proposal) => {
        this.proposals.push(proposal);
    }, (change) => this.changed?.(change));

    attach(changed: (change: RoomChange) => void) {
        this.changed = changed;
    }
    async close() {
        this.edits.clear();
        this.changed = undefined;
    }
    receive(world: FjordWorld, author = 'peer', revision = this.head.revision + 1) {
        this.head = { world, author, revision };
        this.edits.receive(this.head);
    }
    async accept(world: FjordWorld, revision = this.head.revision + 1) {
        await expect.poll(() => this.proposals.length).toBe(1);
        this.receive(world, this.proposals.shift()!.id, revision);
    }
}

async function openBuild() {
    const nextId = () => 'solo';
    const slot = { world: createWorld('solo'), savedAt: 1 };
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async () => slot,
            getAll: async () => [slot],
            set: async () => {},
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    const room = new TestRoom();
    openRoom.mockResolvedValueOnce(room);
    await studio.join((world) => RoomSession.open({ roomId: 'cove' }, world));
    studio.mode('Build');
    return { studio, room };
}

function paintedPixels(first: number, second: number) {
    const grid = original.sketch.grid.map((ink, index) => index === 1 ? first : index === 2 ? second : ink);
    return { ...original, sketch: { ...original.sketch, grid } };
}

it.each(['undo', 'redo'])('skips Draw %s when missing peer revisions could hide a repaint', async (action) => {
    const { studio, room } = await openBuild();
    studio.mode('Draw');
    const mine = paintedPixels(2, 0);
    studio.paint(mine.sketch);
    await room.accept(mine);
    const redo = action === 'redo';
    if (redo) {
        studio.history(false);
        await room.accept(original);
    }
    const restored = redo ? original : mine;
    room.receive(restored, 'peer', room.head.revision + 2);
    studio.history(redo);
    expect(studio.snapshot().world).toEqual(restored);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});

it('protects a peer repaint behind a pending Draw stroke while keeping the disjoint stroke undoable', async () => {
    const { studio, room } = await openBuild();
    studio.mode('Draw');
    const mine = paintedPixels(2, 0);
    studio.paint(mine.sketch);
    await room.accept(mine);
    const both = paintedPixels(2, 4);
    studio.paint(both.sketch);
    room.receive(paintedPixels(3, 0));
    room.receive(mine);
    expect(studio.snapshot().world).toEqual(both);
    await room.accept(both);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mine);
    await room.accept(mine);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mine);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});

it('does not queue Draw undo while a peer could repaint an older stroke', async () => {
    const { studio, room } = await openBuild();
    studio.mode('Draw');
    const mine = paintedPixels(2, 0);
    studio.paint(mine.sketch);
    await room.accept(mine);
    const both = paintedPixels(2, 4);
    studio.paint(both.sketch);
    studio.history(false);
    studio.history(false);
    expect(studio.snapshot().notice).toMatch(/wait/i);
    room.receive(paintedPixels(3, 0));
    room.receive(mine);
    await room.accept(both);
    expect(studio.snapshot().world).toEqual(both);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});

it('preserves Draw undo when only my acknowledgement is missing before a disjoint peer stroke', async () => {
    const { studio, room } = await openBuild();
    studio.mode('Draw');
    studio.paint(paintedPixels(2, 0).sketch);
    await expect.poll(() => room.proposals.length).toBe(1);
    room.receive(paintedPixels(2, 4), 'peer', 3);
    room.edits.verdict({ id: room.proposals[0].id, revision: 2, error: '' });
    studio.history(false);
    expect(studio.snapshot().world).toEqual(paintedPixels(0, 4));
    await studio.dispose();
});

it('skips undo when a later artist returns a block to my colour', async () => {
    const { studio, room } = await openBuild();
    expect(studio.commit(paintedBlocks({ 0: 8 }))).toBe(true);
    await room.accept(paintedBlocks({ 0: 8 }));
    room.receive(paintedBlocks({ 0: 5 }));
    room.receive(paintedBlocks({ 0: 8 }));
    studio.history(false);
    expect(studio.snapshot().world).toEqual(paintedBlocks({ 0: 8 }));
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    expect(studio.canRedo).toBe(false);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});

it('skips redo after a peer paints and restores the previously undone block', async () => {
    const { studio, room } = await openBuild();
    studio.commit(paintedBlocks({ 0: 8 }));
    await room.accept(paintedBlocks({ 0: 8 }));
    studio.history(false);
    await room.accept(original);
    room.receive(paintedBlocks({ 0: 5 }));
    room.receive(original);
    studio.history(true);
    expect(studio.snapshot().world).toEqual(original);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    expect(studio.canUndo).toBe(false);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});

const mint = paintedBlocks({ 0: 8 });
const sketch = mint.objects[0].sketch;
const lights = { effect: 'Lights', properties: { gloss: 50, transparency: 25, reflection: 10 } } as const;
it.each(
    [
        ['face paint', { ...sketch, faceInks: { 4: 7 } }],
        ['face finish', { ...sketch, faceFinishes: { 4: lights } }],
        ['depth', { ...sketch, depth: 3 }],
        ['base column', { ...sketch, grid: sketch.grid.map((ink, i) => i === 0 ? 0 : ink) }],
        ['block removal', { ...sketch, overrides: { 0: 0 } }]
    ] as const
)('remembers an intervening %s change on the edited block', async (_, changed) => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await room.accept(mint);
    room.receive({ ...mint, objects: [{ ...fish, sketch: changed }] });
    room.receive(mint);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mint);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    await studio.dispose();
});

it('does not reuse block history when a removed creation returns', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await room.accept(mint);
    room.receive(blank);
    room.receive(mint);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mint);
    expect(studio.canRedo).toBe(false);
    await studio.dispose();
});

it('protects a block changed and restored behind a pending rename', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await room.accept(mint);
    const renamed = { ...mint, name: 'Mint' };
    studio.commit(renamed);
    room.receive(paintedBlocks({ 0: 5 }));
    room.receive(mint);
    expect(studio.snapshot().world).toEqual(renamed);
    await room.accept(renamed);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mint);
    await room.accept(mint);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mint);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    await studio.dispose();
});

it('does not infer block ownership from equal snapshots across missing revisions', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await room.accept(mint);
    room.receive(mint, 'peer', 4);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mint);
    expect(studio.canRedo).toBe(false);
    await studio.dispose();
});

it('keeps rapid personal strokes undoable and redoable through their own acknowledgements', async () => {
    const { studio, room } = await openBuild();
    const violet = paintedBlocks({ 0: 5 });
    studio.commit(mint);
    studio.commit(violet);
    await room.accept(mint);
    expect(studio.snapshot().world).toEqual(violet);
    await room.accept(violet);
    for (const [redo, expected] of [[false, mint], [false, original], [true, mint], [true, violet]] as const) {
        studio.history(redo);
        expect(studio.snapshot().world).toEqual(expected);
        await room.accept(expected);
    }
    await studio.dispose();
});

it('undoes a block when a merged acknowledgement also brings a different block and a second creation', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    const other = { ...fish, id: 'other', x: 5, sketch: { ...sketch, overrides: { 0: 5 } } };
    const accepted = { ...fish, sketch: { ...sketch, overrides: { 0: 8, 1: 5 } } };
    await room.accept({ ...original, objects: [other, accepted] }, 3);
    studio.history(false);
    expect(studio.snapshot().world.objects).toEqual([other, { ...fish, sketch: { ...sketch, overrides: { 1: 5 } } }]);
    await studio.dispose();
});

it('leaves history intact for changes to the same address on a different creation and a neighbouring face', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await room.accept(mint);
    const neighbour = { ...fish, id: 'neighbour', x: 5, sketch: { ...sketch, overrides: { 0: 5 } } };
    const finish = { 10: lights };
    room.receive({ ...mint, objects: [{ ...fish, sketch: { ...sketch, faceFinishes: finish } }, neighbour] });
    studio.history(false);
    expect(studio.snapshot().world.objects).toEqual([{ ...fish, sketch: { ...fish.sketch, faceFinishes: finish } }, neighbour]);
    await studio.dispose();
});

it('protects personal face finishes from a later repaint of their block', async () => {
    const { studio, room } = await openBuild();
    const finished = { ...fish, sketch: { ...fish.sketch, faceFinishes: { 4: lights } } };
    const lit = { ...original, objects: [finished] };
    studio.commit(lit);
    await room.accept(lit);
    room.receive({ ...lit, objects: [{ ...finished, sketch: { ...finished.sketch, overrides: { 0: 5 } } }] });
    room.receive(lit);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(lit);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    await studio.dispose();
});

it('retains a disjoint tap when the next peer snapshot arrives before my verdict', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await expect.poll(() => room.proposals.length).toBe(1);
    const merged = { ...fish, sketch: { ...sketch, overrides: { 0: 8, 1: 5 } } };
    room.receive({ ...original, objects: [merged] }, 'peer', 3);
    room.edits.verdict({ id: room.proposals[0].id, revision: 2, error: '' });
    studio.history(false);
    expect(studio.snapshot().world.objects[0].sketch.overrides).toEqual({ 1: 5 });
    await studio.dispose();
});

it('does not queue a stale undo while the missing revision could still belong to a peer', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await room.accept(mint);
    const renamed = { ...mint, name: 'Mint' };
    studio.commit(renamed);
    room.receive(mint, 'peer', 4);
    studio.history(false);
    studio.history(false);
    expect(studio.snapshot().world.objects).toEqual(mint.objects);
    expect(studio.snapshot().notice).toMatch(/wait/i);
    await room.accept(renamed);
    studio.history(false);
    await room.accept(mint);
    studio.history(false);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    expect(studio.snapshot().world).toEqual(mint);
    await studio.dispose();
});

it('keeps undo out of a pending proposal while a peer repaints an older block', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await room.accept(mint);
    const both = paintedBlocks({ 0: 8, 1: 8 });
    studio.commit(both);
    await expect.poll(() => room.proposals.length).toBe(1);
    studio.history(false);
    studio.history(false);
    const waiting = studio.snapshot();
    room.receive(paintedBlocks({ 0: 5 }));
    room.receive(mint);
    await room.accept(both);
    expect(studio.snapshot().world.objects[0].sketch.overrides).toEqual({ 0: 8, 1: 8 });
    expect(room.edits.saving).toBe(false);
    expect(waiting.world).toEqual(both);
    expect(waiting.notice).toMatch(/wait/i);

    studio.history(false);
    expect(studio.snapshot().world).toEqual(mint);
    await room.accept(mint);
    studio.history(false);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    expect(studio.snapshot().world).toEqual(mint);
    await studio.dispose();
});

it('takes back at once what I drew after my edit went out, and waits with that edit itself', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await expect.poll(() => room.proposals.length).toBe(1);
    studio.commit(paintedBlocks({ 0: 8, 1: 8 }));
    studio.commit(paintedBlocks({ 0: 8, 1: 8, 2: 8 }));
    studio.history(false);
    expect(studio.snapshot().world).toEqual(paintedBlocks({ 0: 8, 1: 8 }));
    studio.history(true);
    expect(studio.snapshot().world).toEqual(paintedBlocks({ 0: 8, 1: 8, 2: 8 }));
    studio.history(false);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mint);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(mint);
    expect(studio.snapshot().notice).toMatch(/wait/i);
    room.receive(paintedBlocks({ 5: 5 }));
    await room.accept(paintedBlocks({ 0: 8, 5: 5 }));
    expect(studio.snapshot().world).toEqual(paintedBlocks({ 0: 8, 5: 5 }));
    await studio.dispose();
});

it('does not take back a Draw stroke under way because a later Build edit has not gone out yet', async () => {
    const { studio, room } = await openBuild();
    studio.mode('Draw');
    const stroke = paintedPixels(2, 0);
    studio.paint(stroke.sketch);
    await expect.poll(() => room.proposals.length).toBe(1);
    studio.mode('Build');
    const both = { ...stroke, objects: mint.objects };
    studio.commit(both);
    studio.mode('Draw');
    studio.history(false);
    expect(studio.snapshot().world).toEqual(both);
    expect(studio.snapshot().notice).toMatch(/wait/i);
    await studio.dispose();
});

it('keeps redo from reapplying paint after a peer clears it while another redo is pending', async () => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await room.accept(mint);
    const both = paintedBlocks({ 0: 8, 1: 8 });
    studio.commit(both);
    await room.accept(both);
    studio.history(false);
    await room.accept(mint);
    studio.history(false);
    await room.accept(original);

    studio.history(true);
    await expect.poll(() => room.proposals.length).toBe(1);
    studio.history(true);
    const waiting = studio.snapshot();
    room.receive(paintedBlocks({ 1: 5 }));
    room.receive(original);
    await room.accept(mint);
    expect(studio.snapshot().world.objects[0].sketch.overrides).toEqual({ 0: 8 });
    expect(room.edits.saving).toBe(false);
    expect(waiting.world).toEqual(mint);
    expect(waiting.notice).toMatch(/wait/i);
    studio.history(true);
    expect(studio.snapshot().notice).toMatch(/skipped/i);
    expect(studio.snapshot().world).toEqual(mint);
    await studio.dispose();
});

it.each(['before', 'after'])('keeps undo when only my snapshot is missing and my verdict arrives %s the peer head', async (timing) => {
    const { studio, room } = await openBuild();
    studio.commit(mint);
    await expect.poll(() => room.proposals.length).toBe(1);
    room.receive(paintedBlocks({ 1: 5 }));
    const verdict = { id: room.proposals[0].id, revision: 3, error: '' };
    if (timing === 'before') {
        room.edits.verdict(verdict);
    }
    room.receive(paintedBlocks({ 0: 8, 1: 7 }), 'peer', 4);
    if (timing === 'after') {
        room.edits.verdict(verdict);
    }
    expect(room.edits.saving).toBe(false);
    studio.history(false);
    expect(studio.snapshot().world.objects[0].sketch.overrides).toEqual({ 1: 7 });
    await studio.dispose();
});

it('keeps every stroke painted while earlier ones are still on their way', async () => {
    const { studio, room } = await openBuild();
    studio.select('fish');
    studio.tool('Paint');
    studio.ink(8);
    studio.dragBrush({ shape: 'Brush', size: 1, strength: 1, mirror: 'Off' });
    const paint = (block: number) => finishSculpting(studio, startSculpting(studio, { id: 'fish', block, face: 4 })!);
    paint(0);
    await expect.poll(() => room.proposals.length).toBe(1);
    const held = startSculpting(studio, { id: 'fish', block: 1, face: 4 })!;
    room.receive(paintedBlocks({ 0: 8 }), room.proposals.shift()!.id);
    studio.commit({ ...studio.snapshot().world, name: 'Mint' });
    await room.accept({ ...paintedBlocks({ 0: 8 }), name: 'Mint' });
    finishSculpting(studio, held);
    await expect.poll(() => room.proposals.length).toBe(1);
    studio.ink(5);
    paint(0);
    await room.accept({ ...paintedBlocks({ 0: 8, 1: 8 }), name: 'Mint' });
    await room.accept({ ...paintedBlocks({ 0: 5, 1: 8 }), name: 'Mint' });
    expect(studio.sketch.overrides).toEqual({ 0: 5, 1: 8 });
    expect(studio.snapshot().notice).toBe('');
    await studio.dispose();
});

it('does not paint over a peer restoring the original block during a held stroke', async () => {
    const { studio, room } = await openBuild();
    studio.select('fish');
    studio.tool('Paint');
    studio.ink(8);
    studio.dragBrush({ shape: 'Brush', size: 1, strength: 1, mirror: 'Off' });
    const held = startSculpting(studio, { id: 'fish', block: 0, face: 4 })!;
    room.receive(paintedBlocks({ 0: 5 }));
    room.receive(original);
    finishSculpting(studio, held, { id: 'fish', block: 1, face: 4 });
    expect(studio.sketch.overrides).toEqual({});
    expect(studio.snapshot().notice).toMatch(/changed/i);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});

it('rejects a held Add when a peer removes both supporting faces before release', async () => {
    const { studio, room } = await openBuild();
    room.receive(paintedBlocks({ 0: 0, 1: 0 }));
    studio.select('fish');
    studio.tool('Add');
    studio.ink(8);
    studio.dragBrush({ shape: 'Brush', size: 1, strength: 1, mirror: 'Off' });
    const held = startSculpting(studio, { id: 'fish', block: 4096, face: 4 })!;
    held.hits.push({ id: 'fish', block: 4097, face: 4 });
    const accepted = paintedBlocks({ 0: 0, 1: 0, 4096: 0, 4097: 0 });
    room.receive(accepted);
    finishSculpting(studio, held, { id: 'fish', block: 8193, face: 4 });
    expect(studio.snapshot().world).toEqual(accepted);
    expect(studio.snapshot().notice).toMatch(/changed/i);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});

it.each([1, 2])('rejects a peer repaint inside a Paint stroke with starting edge ink %i', async (edge) => {
    const { studio, room } = await openBuild();
    room.receive(paintedBlocks({ 0: edge, 1: 1, 2: edge }));
    studio.select('fish');
    studio.tool('Paint');
    studio.ink(1);
    studio.dragBrush({ shape: 'Brush', size: 1, strength: 1, mirror: 'Off' });
    const held = startSculpting(studio, { id: 'fish', block: 0, face: 4 })!;
    const accepted = paintedBlocks({ 0: edge, 1: 5, 2: edge });
    room.receive(accepted);
    finishSculpting(studio, held, { id: 'fish', block: 2, face: 4 });
    expect(studio.snapshot().world).toEqual(accepted);
    expect(studio.snapshot().notice).toMatch(/changed/i);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});

it('stops a held brush across a room restore even when the same creation remains', async () => {
    const { studio, room } = await openBuild();
    room.receive({ ...original, name: 'New name' });
    studio.select('fish');
    studio.tool('Paint');
    studio.ink(8);
    studio.dragBrush({ shape: 'Brush', size: 1, strength: 1, mirror: 'Off' });
    const held = startSculpting(studio, { id: 'fish', block: 0, face: 4 })!;
    room.head = { world: original, author: 'restore', revision: 3 };
    room.edits.receive(room.head, true);
    finishSculpting(studio, held, { id: 'fish', block: 1, face: 4 });
    expect(studio.snapshot().world).toEqual(original);
    expect(studio.snapshot().notice).toMatch(/changed/i);
    expect(room.edits.saving).toBe(false);
    await studio.dispose();
});
