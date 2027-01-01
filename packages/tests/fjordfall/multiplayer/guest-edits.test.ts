import { expect, it, vi } from 'vitest';

import type { Verdict } from '../../../../apps/fjordfall/src/multiplayer/channels/room-protocol.ts';
import { splitTransfer } from '../../../../apps/fjordfall/src/multiplayer/publication/transfer.ts';
import { packWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import type { FjordWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { createWorldOfParts } from './shared-room/large-world.ts';
import { during, pass, type Player, type SharedRoom } from './shared-room/shared-room.ts';
import { addTrout, rename, useSharedRooms } from './shared-room/use-shared-rooms.ts';

vi.mock('../../../../apps/fjordfall/src/multiplayer/connect-room.ts', async () => (await import('./shared-room/shared-room.ts')).createPageConnection());
vi.mock(
    '../../../../apps/fjordfall/src/world/storage/compressed-file.ts',
    async (original) => (await import('./shared-room/shared-room.ts')).createPackingOutsideTime(await original())
);
vi.mock('@shared-web/browser/rallar.ts', async () => ({ rallar: (await import('./shared-room/shared-room.ts')).createPageRallar() }));

const { openRoom, join } = useSharedRooms();

function objectIds({ room }: Player) {
    return room.head.world.objects.map(({ id }) => id);
}

it('keeps the edit of a guest who leaves right after it, and lets everyone go at once', async () => {
    const world = await createWorldOfParts(13);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    const friend = await join(shared, 'friend', world);
    await pass(5000);

    rename(host, 'Named');
    await pass(200);
    addTrout(guest);
    await pass(1000);
    await during(Promise.all([guest.room.close(), friend.room.close()]));
    expect(objectIds(host)).toEqual(['painted']);
    expect([...host.room.access.members.keys()]).toEqual(['host']);
    expect([...host.room.presence.present.keys()]).toEqual([]);

    await pass(30_000, () => objectIds(host).length === 2);
    expect(objectIds(host)).toEqual(['painted', 'trout']);
}, 60_000);

it.each(['leaves', 'closes the tab'])('keeps the edit of a guest who %s and comes back while it still waits', async (how) => {
    const world = await createWorldOfParts(20);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    await pass(5000);

    rename(host, 'Named');
    await pass(200);
    addTrout(guest);
    await pass(2000);
    if (how === 'leaves') {
        await during(guest.room.close());
    }
    else {
        guest.drop();
    }
    const returned = await join(shared, 'guest@2', world);
    await pass(200);
    expect([...host.room.access.members.keys()]).toEqual(['host', 'guest@2']);

    await pass(30_000, () => objectIds(returned).length === 2);
    expect(objectIds(returned)).toEqual(['painted', 'trout']);
}, 60_000);

it('counts the host\'s newest decision on a role for an edit that waits, also after its guest came back', async () => {
    const world = await createWorldOfParts(40);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    await pass(5000);

    rename(host, 'Named');
    await pass(200);
    addTrout(guest);
    await pass(3500);
    await during(guest.room.close());
    await join(shared, 'guest@2', world);
    await pass(200);
    host.room.access.assign('guest@2', { role: 'Spectator', team: '' });
    await pass(40_000);

    expect(host.room.head.world.name).toBe('Named');
    expect(objectIds(host)).toEqual(['painted']);
}, 60_000);

it('sends no more parts of an edit once the room can no longer share the drawing', async () => {
    const world = await createWorldOfParts(60);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);

    addTrout(guest);
    await pass(1500);
    guest.room.document.stopPublishing();
    await pass(20_000, () => objectIds(host).length === 2);

    expect(objectIds(host)).toEqual(['painted']);
}, 60_000);

it('goes on with the next edit after one that failed at the host', async () => {
    const world = await createWorldOfParts(1);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    vi.spyOn(host.room, 'command').mockRejectedValueOnce(new Error('broken'));

    rename(guest, 'Lost');
    await pass(20_000, () => guest.notices.length > 0);
    rename(guest, 'Named');
    await pass(5000);

    expect(guest.notices).toEqual([expect.stringContaining('unconfirmed')]);
    expect(host.room.head.world.name).toBe('Named');
}, 60_000);

it('tells a host who enters the world that it waits for the edit of a guest', async () => {
    const world = await createWorldOfParts(40);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    await pass(5000);
    addTrout(guest);
    await pass(3500);

    host.room.setPlaying(true);
    expect(host.notices).toEqual([expect.stringMatching(/being saved.*after/)]);
    await pass(30_000, () => !!host.room.play);

    expect(host.room.play).toBeDefined();
    expect(objectIds(host)).toEqual(['painted', 'trout']);
}, 60_000);

it('tells a host who edits while the world waits to open that it stays in Build', async () => {
    const world = await createWorldOfParts(40);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    await pass(5000);
    addTrout(guest);
    await pass(3500);

    host.room.setPlaying(true);
    rename(host, 'Named');
    await pass(60_000, () => !host.room.edits.saving);

    expect(host.room.play).toBeUndefined();
    expect(host.room.head.world.name).toBe('Named');
    expect(host.notices.at(-1)).toMatch(/enter.*again/i);
}, 60_000);

async function sendEdit(shared: SharedRoom, world: FjordWorld, { id, session = 'guest' }: { id: string; session?: string; }) {
    const proposal = { id, base: 1, data: await packWorld(world) };
    await during(shared.pages.get(session)!.sendIntent({ kind: 'edit', round: 0, proposal }));
}

function watchVerdicts(shared: SharedRoom, session: string) {
    const verdicts: Verdict[] = [];
    const page = shared.pages.get(session)!;
    const { onOutput } = page.relay!;
    page.relay = { ...page.relay!, onOutput: (message) => (verdicts.push(message.data), onOutput(message)) };
    return verdicts;
}

it.each(['stays', 'comes back'])('takes no more than one edit of a guest who %s after the one under way', async (how) => {
    const world = await createWorldOfParts(1);
    const { shared, host } = await openRoom(world);
    let guest = await join(shared, 'guest', world);
    let session = 'guest';
    const large = await createWorldOfParts(40);
    host.room.edits.edit(large);
    await pass(300);

    const deeper = { ...world, sketch: { ...world.sketch, depth: 3 } };
    await sendEdit(shared, { ...world, name: 'Named' }, { id: 'first' });
    await sendEdit(shared, deeper, { id: 'second' });
    if (how === 'comes back') {
        await during(guest.room.close());
        session = 'guest@2';
        guest = await join(shared, session, world);
    }
    const verdicts = watchVerdicts(shared, session);
    await sendEdit(shared, deeper, { id: 'third', session });
    await pass(500);
    expect(verdicts).toEqual([expect.objectContaining({ id: 'third', error: expect.stringMatching(/paused/i) })]);

    await pass(30_000, () => host.room.head.revision === 4);
    expect(host.room.head).toMatchObject({ revision: 4, author: 'second' });
    await pass(20_000, () => guest.room.head.revision === 4);
    rename(guest, 'Later');
    await pass(20_000, () => host.room.head.world.name === 'Later');
    expect(host.room.head.world.name).toBe('Later');
}, 60_000);

it('keeps an edit whose last part arrives just before its guest leaves', async () => {
    const world = await createWorldOfParts(3);
    const { shared, host } = await openRoom(world);
    await join(shared, 'guest', world);
    await pass(1000);
    const { manifest, chunks } = await splitTransfer(await packWorld({ ...world, name: 'Named' }));
    const page = shared.pages.get('guest')!;

    const parts = chunks.map((data, index) => page.sendIntent({ kind: 'chunk', round: 0, part: { id: 'edit', base: 1, data, index, manifest } }));
    await during(Promise.all([...parts, page.sendIntent({ kind: 'depart', round: 0 })]));
    await pass(5000);

    expect([...host.room.access.members.keys()]).toEqual(['host']);
    expect(host.room.head.world.name).toBe('Named');
}, 60_000);

it('keeps what a guest drew before and after a short disconnect while the first edit still waits', async () => {
    const world = await createWorldOfParts(60);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    await pass(5000);

    rename(host, 'Named');
    await pass(300);
    addTrout(guest);
    await pass(6000);
    guest.drop();
    await pass(500);
    guest.restore();
    await pass(10_000, () => !guest.room.offline);
    guest.room.edits.edit({ ...guest.room.world, sketch: { ...guest.room.world.sketch, depth: 3 } });
    await pass(90_000, () => host.room.head.world.sketch.depth === 3);

    expect(objectIds(host)).toEqual(['painted', 'trout']);
    expect(host.room.head.world).toMatchObject({ name: 'Named', sketch: { depth: 3 } });
    expect(guest.notices.filter((notice) => /paused|unconfirmed/.test(notice))).toEqual([]);
}, 120_000);

it('never refuses one of many quick strokes of a guest', async () => {
    const world = await createWorldOfParts(13);
    const { shared, host } = await openRoom(world);
    const guest = await join(shared, 'guest', world);
    await pass(5000);

    for (let stroke = 1; stroke <= 60; stroke++) {
        rename(guest, `Stroke ${stroke}`);
        await pass(100);
    }
    await pass(60_000, () => host.room.head.world.name === 'Stroke 60');

    expect(host.room.head.world.name).toBe('Stroke 60');
    expect(guest.notices).toEqual([]);
}, 120_000);
