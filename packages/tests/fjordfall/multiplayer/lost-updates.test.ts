import { expect, it, vi } from 'vitest';

import { createWorldOfParts } from './shared-room/large-world.ts';
import { during, pass, SharedRoom, type Player } from './shared-room/shared-room.ts';
import { addTrout, rename, useSharedRooms } from './shared-room/use-shared-rooms.ts';

vi.mock('../../../../apps/fjordfall/src/multiplayer/connect-room.ts', async () => (await import('./shared-room/shared-room.ts')).createPageConnection());
vi.mock(
    '../../../../apps/fjordfall/src/world/storage/compressed-file.ts',
    async (original) => (await import('./shared-room/shared-room.ts')).createPackingOutsideTime(await original())
);
vi.mock('@shared-web/browser/rallar.ts', async () => ({ rallar: (await import('./shared-room/shared-room.ts')).createPageRallar() }));

const { openRoom, join } = useSharedRooms();

function sees({ room }: Player, name: string) {
    return room.head.world.name === name;
}

it.each([1, 20])('tells the host that its last edit is not saved, and leaves it in their copy (%i parts)', async (parts) => {
    const { shared, host } = await openRoom(await createWorldOfParts(parts));

    shared.server.saving = 'loses';
    rename(host, 'Never saved');
    await pass(60_000, () => host.room.offline);

    expect(host.notices.at(-1)).toContain('Save local copy');
    expect(host.room.world.name).toBe('Never saved');
}, 30_000);

it('leaves the host with what they drew while an earlier edit could not be saved', async () => {
    const { shared, host } = await openRoom(await createWorldOfParts(40));

    shared.server.saving = 'loses';
    rename(host, 'Never saved');
    await pass(20_000);
    rename(host, 'Drawn meanwhile');
    await pass(60_000, () => host.room.offline);
    await pass(5000);

    expect(host.notices.at(-1)).toContain('Save local copy');
    expect(host.room.world.name).toBe('Drawn meanwhile');
}, 30_000);

it('leaves the host with what they drew and what the room had taken from a guest', async () => {
    const world = await createWorldOfParts(20);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);

    rename(host, 'Drawn first');
    await pass(100);
    addTrout(guest);
    await pass(1500);
    rename(host, 'Drawn last');
    await pass(60_000, () => host.room.head.world.name === 'Drawn first');
    await pass(1800);
    shared.server.saving = 'loses';
    await pass(90_000, () => host.room.offline);

    expect(host.room.offline).toBe(true);
    expect(host.room.world).toMatchObject({ name: 'Drawn last', objects: [{ id: 'painted' }, { id: 'trout' }] });
}, 60_000);

it.each([1, 50])('sends the last edit again when the server lost it, no faster than the server takes it (%i parts)', async (parts) => {
    const world = await createWorldOfParts(parts);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);

    shared.server.saving = 'loses';
    rename(host, 'Lost once');
    await pass(10_000);
    shared.server.saving = 'saves';
    await pass(60_000, () => sees(guest, 'Lost once'));

    expect(sees(guest, 'Lost once')).toBe(true);
    expect([...host.notices, ...guest.notices]).toEqual([]);
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it('waits for the answer to the last attempt before it gives the room up', async () => {
    const { shared, host } = await openRoom(await createWorldOfParts(40));
    await pass(5000);

    shared.server.saving = 'loses';
    rename(host, 'Saved late');
    await pass(29_000);
    shared.server.saving = 'saves';
    await pass(60_000, () => host.room.offline || !host.room.edits.saving);
    await pass(10_000);

    expect(host.notices).toEqual([]);
    expect(host.room.offline).toBe(false);
}, 30_000);

it('goes on with a new edit in a room that has only just recovered', async () => {
    const { shared, host } = await openRoom(await createWorldOfParts(1));
    const large = await createWorldOfParts(40);

    shared.server.saving = 'loses';
    rename(host, 'Saved late');
    await pass(29_000);
    shared.server.saving = 'saves';
    await pass(60_000, () => shared.server.saved > 1);
    await pass(1600);
    host.room.edits.edit(large);
    await pass(20_000);

    expect(host.notices).toEqual([]);
    expect(host.room.head.world).toEqual(large);
}, 30_000);

it.each([
    { dropped: 'host', away: 3000 },
    { dropped: 'host', away: 45_000 },
    { dropped: 'host', away: 60_000 },
    { dropped: 'guest', away: 3000 }
])('goes on with a large drawing after the $dropped was away for $away ms', async ({ dropped, away }) => {
    const world = await createWorldOfParts(60);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    const player = dropped === 'host' ? host : guest;
    await pass(5000);

    rename(host, 'Going out');
    await pass(500);
    rename(host, 'Drawn meanwhile');
    await pass(100);
    player.drop();
    await pass(away);
    expect(host.room.world.name).toBe('Drawn meanwhile');
    player.restore();
    await pass(60_000, () => !host.room.offline && !guest.room.offline);
    expect(host.room.world.name).toBe('Drawn meanwhile');
    addTrout(host);
    await pass(90_000, () => guest.room.head.world.objects.length === 2);

    expect(guest.room.head.world.name).toBe('Drawn meanwhile');
    expect(guest.room.head.world.objects).toEqual([world.objects[0], expect.objectContaining({ id: 'trout' })]);
    expect([host.room.offline, guest.room.offline]).toEqual([false, false]);
    expect(shared.server.refused).toEqual([]);
}, 90_000);

it('starts counting anew once the host is back from a server that saved nothing and restarted', async () => {
    const { shared, host } = await openRoom(await createWorldOfParts(1));

    shared.server.saving = 'loses';
    rename(host, 'Saved after the restart');
    await pass(33_000);
    host.drop();
    await pass(10_000);
    shared.server.saving = 'saves';
    host.restore();
    await pass(20_000);

    expect(host.room.offline).toBe(false);
    expect(host.room.head.world.name).toBe('Saved after the restart');
    expect(host.notices.at(-1)).toBe('You are back in the room.');
}, 30_000);

it('sends no more than the server takes when the host is back at once', async () => {
    const world = await createWorldOfParts(60);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    await pass(5000);

    rename(host, 'Going out');
    await pass(200);
    host.drop();
    await pass(200);
    host.restore();
    await pass(60_000, () => sees(guest, 'Going out'));

    expect(sees(guest, 'Going out')).toBe(true);
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it('goes on with a large drawing before the first heartbeat after the return', async () => {
    const { shared, host } = await openRoom(await createWorldOfParts(60));
    Object.assign(shared.server, { saveMs: 0, answerMs: 0 });
    await pass(5000);

    rename(host, 'Going out');
    await pass(1000);
    host.drop();
    await pass(5000);
    host.restore();
    await pass(30_000, () => !host.room.edits.saving);

    expect(host.room.head.world.name).toBe('Going out');
}, 30_000);

it('publishes the changes of a finished creation although the host lost its connection meanwhile', async () => {
    const world = await createWorldOfParts(60);
    const { host } = await openRoom(world);
    await pass(5000);
    const [painted] = world.objects;
    expect(await during(host.room.leases.acquire(painted))).toBe(true);

    host.room.edits.edit({ ...world, objects: [{ ...painted, speed: 5 }] }, host.room.leases.token(painted.id));
    await pass(1000);
    host.drop();
    await pass(3000);
    host.restore();
    await pass(60_000, () => !host.room.edits.saving);

    expect(host.room.head.world.objects[0].speed).toBe(5);
}, 30_000);

it('gives a later edit all its attempts again', async () => {
    const { shared, host } = await openRoom(await createWorldOfParts(1));

    for (const [name, lostMs] of [['Saved at the last attempt', 29_000], ['Saved at the second', 8000]] as const) {
        shared.server.saving = 'loses';
        rename(host, name);
        await pass(lostMs);
        shared.server.saving = 'saves';
        await pass(10_000);
    }

    expect(host.notices).toEqual([]);
    expect(host.room.offline).toBe(false);
}, 30_000);

it('sends nothing more once the room is lost', async () => {
    const { shared, host } = await openRoom(await createWorldOfParts(118));
    await pass(45_000);

    rename(host, 'Going out');
    await pass(500);
    host.room.lose();
    await pass(5000);
    const { saved } = shared.server;
    await pass(60_000);

    expect(shared.server.saved).toBe(saved);
    expect(host.room.world.name).toBe('Going out');
}, 30_000);

it('gives up opening a room whose connection is lost while its large drawing goes out', async () => {
    const world = await createWorldOfParts(60);
    const shared = new SharedRoom();
    const opening = shared.open(world).then(() => 'opened', () => 'given up');
    await pass(1000);
    shared.server.drop('host');
    shared.pages.get('host')!.connected = false;

    expect(await during(opening, 65_000)).toBe('given up');
}, 30_000);
