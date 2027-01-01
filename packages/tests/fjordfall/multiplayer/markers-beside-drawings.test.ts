import { afterEach, expect, it, vi } from 'vitest';

import type { FjordWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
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
const moving: ReturnType<typeof setInterval>[] = [];
afterEach(stopPointing);

function keepMoving(move: (count: number) => void, everyMs: number) {
    let moves = 0;
    moving.push(setInterval(() => move(moves++), everyMs));
}

function stopPointing() {
    moving.splice(0).forEach(clearInterval);
}

/** The player's pointer goes to and fro over the painted creation, as often as the studio follows it. */
function keepPointing({ room }: Player) {
    keepMoving((count) => room.pointers.pointFace(faceAt(count % 8)), 50);
}

function faceAt(block: number) {
    return { id: 'painted', block, face: 2 };
}

async function openRoomFor(guests: number, world: FjordWorld) {
    const { shared, host } = await openRoom(world);
    const viewers: Player[] = [];
    for (let guest = 1; guest <= guests; guest++) {
        viewers.push(await join(shared, `guest ${guest}`, world));
    }
    await pass(5000);
    return { shared, host, viewers };
}

it.each([
    { parts: 13, viewers: 3, withinMs: 6000 },
    { parts: 60, viewers: 2, withinMs: 10_000 },
    { parts: 60, viewers: 3, withinMs: 10_000 },
    { parts: 118, viewers: 2, withinMs: 20_000 }
])(
    'brings $viewers guests a drawing of $parts parts while the pointer of the host moves',
    async ({ parts, viewers: guests, withinMs }) => {
        const { shared, host, viewers } = await openRoomFor(guests, await createWorldOfParts(parts));
        keepPointing(host);
        await pass(5000);

        rename(host, 'Named');
        await pass(withinMs, () => viewers.every(({ room }) => room.head.world.name === 'Named'));

        expect(viewers.map(({ room }) => room.head.world.name)).toEqual(viewers.map(() => 'Named'));
        expect([host, ...viewers].flatMap(({ notices }) => notices)).toEqual([]);
        expect(shared.server.refused).toEqual([]);
    },
    120_000
);

it.each([1, 3])('goes on showing %i guests where the host points', async (guests) => {
    const { shared, host, viewers } = await openRoomFor(guests, await createWorldOfParts(1));
    keepPointing(host);
    await pass(10_000);
    stopPointing();
    host.room.pointers.pointFace(faceAt(20));
    await pass(600);

    expect(viewers.map(({ room }) => room.pointers.faces())).toEqual(viewers.map(() => [expect.objectContaining(faceAt(20))]));
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it.each([
    { guests: 3, parts: 0, lateMs: 0 },
    { guests: 5, parts: 0, lateMs: 0 },
    { guests: 3, parts: 13, lateMs: 0 },
    { guests: 5, parts: 13, lateMs: 0 },
    // The direct links overtake a server that is late.
    { guests: 3, parts: 0, lateMs: 100 },
    { guests: 3, parts: 0, lateMs: 200 },
    { guests: 3, parts: 13, lateMs: 200 }
])(
    'goes on showing $guests guests where a friend points while the host draws on the board ($parts parts going out, the server $lateMs ms late)',
    async ({ guests, parts, lateMs }) => {
        const { shared, host, viewers } = await openRoomFor(guests, await createWorldOfParts(parts || 1));
        if (lateMs) {
            shared.links = 'open';
            shared.server.lateMs = lateMs;
        }
        keepMoving((count) => host.room.pointers.point('painted', count % 50), 16);
        keepPointing(viewers[0]);
        if (parts) {
            rename(host, 'Named');
            await pass(20_000, () => viewers.every(({ room }) => room.head.world.name === 'Named'));
            await pass(3000);
        }
        const friends = viewers.slice(1);
        const seenAt = friends.map(() => [Date.now()]);
        for (const [index, { room }] of friends.entries()) {
            const { receive } = room.pointers;
            vi.spyOn(room.pointers, 'receive').mockImplementation(function (this: typeof room.pointers, sender, cursor) {
                if ('markers' in cursor && cursor.markers.length) {
                    seenAt[index].push(Date.now());
                }
                receive.call(this, sender, cursor);
            });
        }
        await pass(8000);

        const longestGaps = seenAt.map((times) => Math.max(...[...times, Date.now()].map((time, index) => time - (times[index - 1] ?? time))));
        expect(Math.max(...longestGaps)).toBeLessThan(1000);
        expect(friends.map(({ room }) => room.pointers.visible('painted'))).toEqual(friends.map(() => [expect.anything()]));
        expect(shared.server.refused).toEqual([]);
    },
    60_000
);

it.each([13, 60])('brings the room the edit of a guest in %i parts while their own pointer moves', async (parts) => {
    const { shared, host, viewers: [guest] } = await openRoomFor(1, await createWorldOfParts(parts));
    keepPointing(guest);
    await pass(5000);

    addTrout(guest);
    await pass(30_000, () => !guest.room.edits.saving);

    expect(host.room.head.world.objects).toHaveLength(2);
    expect(guest.room.head.world).toEqual(host.room.head.world);
    expect([...host.notices, ...guest.notices]).toEqual([]);
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it('sends a lost drawing again although the pointer of the host moves, and then shows it again', async () => {
    const { shared, host, viewers } = await openRoomFor(3, await createWorldOfParts(28));
    keepPointing(host);
    await pass(5000);

    shared.server.saving = 'loses';
    rename(host, 'Lost once');
    await pass(5000);
    shared.server.saving = 'saves';
    await pass(15_000, () => viewers.every(({ room }) => room.head.world.name === 'Lost once'));
    expect(viewers.map(({ room }) => room.head.world.name)).toEqual(viewers.map(() => 'Lost once'));

    await pass(5000);
    expect(viewers.map(({ room }) => room.pointers.faces())).toEqual(viewers.map(() => [expect.objectContaining({ id: 'painted' })]));
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it('shows a pointer that crossed the drawing quickly where it stopped, and hides it when it left', async () => {
    const { shared, viewers: [guest, friend] } = await openRoomFor(2, await createWorldOfParts(1));
    for (let cell = 0; cell < 60; cell++) {
        guest.room.pointers.point('painted', cell);
    }
    await pass(300);
    expect(friend.room.pointers.visible('painted')).toMatchObject([{ cell: 59 }]);

    for (let cell = 0; cell < 60; cell++) {
        guest.room.pointers.point('painted', cell);
    }
    guest.room.pointers.point('painted', -1);
    await pass(300);
    expect(friend.room.pointers.visible('painted')).toEqual([]);
    expect(shared.server.refused).toEqual([]);
}, 60_000);

// The host's heartbeats are 500 ms apart.
it.each([0, 100, 200, 300, 400])('shows where a guest points now after they went from the board back to the scene, begun %i ms later', async (laterMs) => {
    const { shared, host, viewers: [guest] } = await openRoomFor(1, await createWorldOfParts(1));
    await pass(laterMs);
    sendParts(guest, 40);
    guest.room.pointers.pointFace(faceAt(3));
    guest.room.pointers.pointFace(false);
    guest.room.pointers.point('painted', 5);
    guest.room.pointers.point('painted', -1);
    guest.room.pointers.pointFace(faceAt(7));
    await pass(1700);

    expect(host.room.pointers.faces()).toEqual([expect.objectContaining(faceAt(7))]);
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it('shows where a guest points after they fetched the newest drawing slowly', async () => {
    const { shared, host, viewers: [guest] } = await openRoomFor(1, await createWorldOfParts(1));
    const { document } = guest.room;
    const sync = document.sync.bind(document);
    let fetched = false;
    vi.spyOn(document, 'sync').mockImplementation(async (revision) => {
        await sync(revision);
        await new Promise((resolve) => setTimeout(resolve, 400));
        fetched = true;
    });
    rename(host, 'Named');
    await pass(5000, () => fetched);

    sendParts(guest, 40);
    guest.room.pointers.pointFace(faceAt(7));
    await pass(1700);

    expect(host.room.pointers.faces()).toEqual([expect.objectContaining(faceAt(7))]);
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it('does not show where a guest pointed long before the drawing left room for it', async () => {
    const { shared, viewers: [guest, friend] } = await openRoomFor(2, await createWorldOfParts(1));
    sendParts(guest, 70);
    const seen = watchCells(friend);
    guest.room.pointers.point('painted', 5);
    await pass(6000);

    expect(seen).toEqual([]);
    expect(shared.server.refused).toEqual([]);
}, 60_000);

it('does not show where a guest pointed once that guest has left', async () => {
    const { viewers: [guest, friend] } = await openRoomFor(2, await createWorldOfParts(1));
    sendParts(guest, 20);
    const seen = watchCells(friend);
    guest.room.pointers.point('painted', 5);
    await during(guest.room.close());
    await pass(2000);

    expect(seen).toEqual([]);
}, 60_000);

/** Takes from the budget of the page what an edit in so many parts takes. */
function sendParts({ room }: Player, parts: number) {
    for (let part = 0; part < parts; part++) {
        void room.document.updates.admitPart();
    }
}

function watchCells({ room }: Player) {
    const seen: number[] = [];
    room.pointers.subscribe(() => seen.push(...room.pointers.visible('painted').map(({ cell }) => cell)));
    return seen;
}
