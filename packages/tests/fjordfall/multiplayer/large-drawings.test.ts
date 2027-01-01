import { expect, it, vi } from 'vitest';

import { createWorld, type FjordWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { createWorldOfParts } from './shared-room/large-world.ts';
import { during, pass, type Player } from './shared-room/shared-room.ts';
import { addTrout, rename, useSharedRooms } from './shared-room/use-shared-rooms.ts';

vi.mock('../../../../apps/fjordfall/src/multiplayer/connect-room.ts', async () => (await import('./shared-room/shared-room.ts')).createPageConnection());
vi.mock(
    '../../../../apps/fjordfall/src/world/storage/compressed-file.ts',
    async (original) => (await import('./shared-room/shared-room.ts')).createPackingOutsideTime(await original())
);
vi.mock('@shared-web/browser/rallar.ts', async () => ({ rallar: (await import('./shared-room/shared-room.ts')).createPageRallar() }));

const { openRoom, join } = useSharedRooms();

async function editQuickly({ room }: Player, edits: number, world: FjordWorld) {
    for (let edit = 1; edit <= edits; edit++) {
        room.edits.edit({ ...world, name: `Edit ${edit}` });
        await pass(300);
    }
}

/** The longest time that `player` saw nothing new until `done`. */
async function measureLongestGap({ room }: Player, done: () => boolean) {
    let longest = 0;
    while (!done()) {
        const { revision } = room.head;
        const since = Date.now();
        await pass(60_000, () => done() || room.head.revision !== revision);
        longest = Math.max(longest, Date.now() - since);
        if (longest >= 60_000) {
            break;
        }
    }
    return longest;
}

it.each([
    { parts: 1, edits: 60 },
    { parts: 2, edits: 60 },
    { parts: 13, edits: 15 },
    { parts: 118, edits: 1 }
])('keeps the room and the last of $edits quick edits to a drawing of $parts parts', async ({ parts, edits }) => {
    const small = createWorld('shared');
    const { shared, host } = await openRoom(small);
    const guest = await join(shared, 'guest', small);

    await editQuickly(host, edits, await createWorldOfParts(parts));
    await pass(120_000, () => guest.room.head.world.name === `Edit ${edits}`);

    expect(guest.room.head.world.name).toBe(`Edit ${edits}`);
    expect([...host.notices, ...guest.notices]).toEqual([]);
    expect(shared.server.refused).toEqual([]);
}, 120_000);

it('keeps an edit made while a large one is being saved, together with what a guest changes meanwhile', async () => {
    const world = await createWorldOfParts(20);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);

    rename(host, 'Going out');
    await pass(500);
    rename(host, 'Named meanwhile');
    addTrout(guest);
    const arrived = ({ room }: Player) => room.head.world.name === 'Named meanwhile' && room.head.world.objects.length === 2;
    await pass(60_000, () => arrived(host) && arrived(guest));

    expect([...host.notices, ...guest.notices]).toEqual([]);
    expect(guest.room.head.world).toEqual(host.room.head.world);
    expect(guest.room.head.world.name).toBe('Named meanwhile');
    expect(guest.room.head.world.objects.map(({ id }) => id)).toEqual(['painted', 'trout']);
}, 60_000);

it('brings the room the largest edit of a guest without calling it unconfirmed', async () => {
    const small = await createWorldOfParts(1);
    const large = await createWorldOfParts(118);
    const { shared, host } = await openRoom(small);
    const guest = await join(shared, 'guest', small);

    guest.room.edits.edit(large);
    await pass(60_000, () => !guest.room.edits.saving);

    expect(guest.room.head.world).toEqual(large);
    expect(host.room.head.world).toEqual(large);
    expect(guest.notices).toEqual([]);
}, 60_000);

it.each([13, 40, 118])('brings the room what a guest draws while the host draws too (%i parts)', async (parts) => {
    const world = await createWorldOfParts(parts);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);

    rename(host, 'Named');
    await pass(1000);
    addTrout(guest);
    await pass(180_000, () => [host, guest].every(({ room }) => room.head.world.objects.length === 2));

    expect([...host.notices, ...guest.notices]).toEqual([]);
    expect(guest.room.head.world).toMatchObject({ name: 'Named', objects: [{ id: 'painted' }, { id: 'trout' }] });
    expect(host.room.head.world).toEqual(guest.room.head.world);
    expect(shared.server.refused).toEqual([]);
}, 240_000);

it('keeps what a guest goes on drawing while their edit waits for the host', async () => {
    const world = await createWorldOfParts(40);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);

    host.room.edits.edit({ ...world, sketch: { ...world.sketch, depth: 3 } });
    await pass(500);
    addTrout(guest);
    await pass(5000);
    rename(guest, 'Named later');
    await pass(90_000, () => host.room.head.world.name === 'Named later');

    expect([...host.notices, ...guest.notices]).toEqual([]);
    expect(host.room.head.world.objects.map(({ id }) => id)).toEqual(['painted', 'trout']);
}, 120_000);

it.each([2, 13])('shows a guest what the host does while the host goes on editing a drawing of %i parts', async (parts) => {
    const world = await createWorldOfParts(parts);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);

    let editing = true;
    const edits = editQuickly(host, 40, world).then(() => editing = false);
    const gap = await measureLongestGap(guest, () => !editing);
    await edits;

    expect(gap).toBeLessThan(8000);
}, 60_000);

it('does not send faster to a server that saves at once', async () => {
    const world = await createWorldOfParts(20);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    shared.server.saveMs = 1;
    shared.server.answerMs = 0;

    await editQuickly(host, 10, world);
    await pass(60_000, () => guest.room.head.world.name === 'Edit 10');

    expect(guest.room.head.world.name).toBe('Edit 10');
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it('lets a guest join while a large drawing goes out', async () => {
    const world = await createWorldOfParts(60);
    const { shared, host } = await openRoom(world);

    rename(host, 'Going out');
    await pass(2000);
    const guest = await join(shared, 'guest', world);
    await pass(60_000, () => guest.room.head.world.name === 'Going out');

    expect(guest.room.head.world).toEqual({ ...world, name: 'Going out' });
    expect([...host.notices, ...guest.notices]).toEqual([]);
}, 60_000);

it('lets a guest join a room whose long history takes over ten seconds to read', async () => {
    const world = await createWorldOfParts(50);
    const { shared, host } = await openRoom(world);
    for (const name of ['Once', 'Twice']) {
        rename(host, name);
        await pass(60_000, () => !host.room.edits.saving);
    }
    shared.server.historyMs = 300;

    const start = Date.now();
    const guest = await join(shared, 'guest', world);

    expect(Date.now() - start).toBeGreaterThan(10_000);
    expect(guest.room.head.world.name).toBe('Twice');
}, 60_000);

it('does not let a guest wait for ever for a history that comes in too slowly', async () => {
    const world = await createWorldOfParts(50);
    const { shared, host } = await openRoom(world);
    for (const name of ['Once', 'Twice', 'Again']) {
        rename(host, name);
        await pass(60_000, () => !host.room.edits.saving);
    }
    shared.server.historyMs = 5000;

    const joining = shared.join('guest', world).then(() => 'joined', () => 'refused');

    expect(await during(joining, 62_000)).toBe('refused');
}, 60_000);

it('leaves the guests with the last whole drawing when the host leaves while a large one goes out', async () => {
    const world = await createWorldOfParts(40);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);

    rename(host, 'Half sent');
    await pass(1000);
    await during(host.room.close(), 1000);
    await pass(5000);

    expect(guest.room.head.world).toEqual(world);
}, 60_000);
