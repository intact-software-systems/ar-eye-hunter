import { expect, it } from 'vitest';
import { libraryBackup, readBackup } from '../../../../apps/fjordfall/src/library/backup/library-backup.ts';
import { previewBackup } from '../../../../apps/fjordfall/src/library/backup/preview-backup.ts';
import type { LibraryVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

const root: LibraryVersion = { format: 1, id: 'first', parent: '', kind: 'World', folder: 'Harbour', world: createWorld('world') };
const next = { ...root, id: 'next', parent: root.id, description: 'Night' };
const other = { ...root, id: 'other', folder: 'Islands' };
const conflict = { ...root, description: 'Changed here' };
const file = (data: object | null) => new File([JSON.stringify(data)], 'test.json');

it('round trips a versioned library with a parent-first restore, skipping exact copies', async () => {
    const json = libraryBackup([next, root, other]).right!;
    const loaded = await readBackup(new File([json], 'library.json'));
    const plan = (await previewBackup(loaded.right!, [other])).right!;
    expect(plan.add).toEqual([root, next]);
    expect(plan.copies).toEqual([]);
    expect(plan.unchanged).toBe(1);
});
it('rejects malformed envelopes, oversize input, cycles, repeated IDs and incomplete histories', async () => {
    const valid = { format: 'fjordfall-library-1', versions: [root] };
    for (
        const value of [
            null,
            {},
            [root],
            { ...valid, extra: true },
            { ...valid, format: 'v2' },
            ...[[], [root, root], [next], [next, { ...root, parent: 'next' }], [root, { ...other, world: {} }], Array(257).fill(root)].map((versions) => ({
                ...valid,
                versions
            }))
        ]
    ) {
        expect((await readBackup(file(value))).left).toBeTruthy();
    }
    const oversized = new File(['x'], 'large.json');
    Object.defineProperty(oversized, 'size', { value: 64 * 1024 * 1024 + 1 });
    expect((await readBackup(oversized)).left).toContain('64 MiB');
    expect(libraryBackup([]).left).toBeTruthy();
});
it('forks a conflicting family without linking the child to an unrelated local version', async () => {
    const plan = (await previewBackup([next, root, other], [conflict])).right!;
    expect(plan.add).toEqual([other]);
    const [copy, child] = plan.copies;
    expect(copy.id).not.toBe(root.id);
    expect(child.id).not.toBe(next.id);
    expect(child.parent).toBe(copy.id);
    const retry = (await previewBackup([root, next, other], [conflict, copy, other])).right!;
    expect(retry.copies).toEqual([child]);
    expect(retry.unchanged).toBe(2);
});
function storage() {
    const slots = new Map<string, LibraryVersion>();
    const library = new WorldLibrary({
        nextId: () => crypto.randomUUID(),
        now: Date.now,
        exclusive: (op) => op(),
        open: async () => {
            throw Error('no world writes');
        }
    });
    let remaining = 1;
    const open = async () => ({
        getEntries: async () => [...slots.entries()],
        set: async (id: string, entry: LibraryVersion) => {
            if (remaining-- === 0) {
                throw Error('quota');
            }
            expect(slots.has(id)).toBe(false);
            slots.set(id, entry);
        },
        close: async () => true
    });
    return { slots, library, open };
}
it('keeps completed writes on interruption and resumes without duplicating them', async () => {
    const { slots, library, open } = storage();
    const preview = (await previewBackup([next, root], [])).right!;
    expect((await library.restoreVersions(open, preview, 'both')).left).toContain('1 of 2');
    expect([...slots.values()]).toEqual([root]);
    const retry = (await previewBackup([next, root], [root])).right!;
    expect((await library.restoreVersions(open, retry, 'both')).right).toEqual([root, next]);
});
it('rechecks the preview inside the write lock and respects keeping local conflicts', async () => {
    const { slots, library, open } = storage();
    const preview = (await previewBackup([next, root, other], [])).right!;
    slots.set(root.id, conflict);
    expect((await library.restoreVersions(open, preview, 'both')).left).toContain('changed');
    expect([...slots.values()]).toEqual([conflict]);
    const checked = (await previewBackup([next, root, other], [conflict])).right!;
    expect((await library.restoreVersions(open, checked, 'local')).right).toEqual([conflict, other]);
});
it('remaps a placement with its source and detaches unavailable links on export', async () => {
    const item = { ...createObject(root.world, 'fish', { x: 0, z: 1 }), sketch: { ...root.world.sketch, overrides: { 0: 1 } } };
    const source: LibraryVersion = { ...root, kind: 'Creation', world: { ...root.world, objects: [item] } };
    const placed = { ...other, world: { ...other.world, objects: [{ ...item, libraryVersion: root.id }] } };
    const plan = (await previewBackup([placed, source], [conflict])).right!;
    expect(plan.copies[1].world.objects[0].libraryVersion).toBe(plan.copies[0].id);
    expect((await previewBackup([placed], [])).left).toBeTruthy();
    const exported = libraryBackup([placed, next]).right!;
    const detached = (await readBackup(new File([exported], 'partial.json'))).right!;
    expect(detached[0].world.objects[0]).toEqual(item);
    expect(detached[1].parent).toBe('');
});

it('does not silently graft an incoming history onto a dangling local parent', async () => {
    const plan = (await previewBackup([root], [next])).right!;
    expect(plan.add).toEqual([]);
    expect(plan.copies).toHaveLength(1);
});
it('recognizes the same conflicting copy after JSON keys are reordered', async () => {
    const plan = (await previewBackup([root], [conflict])).right!;
    const { world, ...rest } = root;
    const reordered = { world, ...rest };
    const retried = (await previewBackup([reordered], [conflict, ...plan.copies])).right!;
    expect(retried.unchanged).toBe(1);
});
