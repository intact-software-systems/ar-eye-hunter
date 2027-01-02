import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { startRoomViewProcesses, type RoomViewProcesses } from './room-view-processes.ts';
import { createRoomViewingFixture, type RoomViewingFixture } from './room-viewing-fixture.ts';

const OUTAGE = ['Whether a room may be viewed cannot be read; it is read again:', { name: 'Error' }];

let room: RoomViewingFixture;
let processes: RoomViewProcesses;
beforeEach(async () => {
    room = await createRoomViewingFixture({ ada: 'owner', ben: 'member' });
    processes = await startRoomViewProcesses(room);
    await room.agree('ada');
    await room.agree('ben');
});
afterEach(async () => {
    vi.restoreAllMocks();
    processes.first.audience.stop();
    processes.second.audience.stop();
    await room.storage.close();
});

/** The lines that the server writes to its error log from now on. */
function recordErrorLog(): object[] {
    const lines: object[] = [];
    vi.spyOn(console, 'error').mockImplementation((...line) => void lines.push(line));
    return lines;
}

it('reads a room before it looks up viewing ids, and looks up none that nobody waits for', async () => {
    const { first } = processes;
    const reads: string[] = [];
    const lookups = Promise.withResolvers<void>();
    const { findViewedRoom, find } = room.viewings;
    vi.spyOn(room.viewings, 'findViewedRoom').mockImplementation(async (viewingId) => {
        reads.push(viewingId);
        await lookups.promise;
        return await findViewedRoom.call(room.viewings, viewingId);
    });
    vi.spyOn(room.viewings, 'find').mockImplementation(async (roomRef) => {
        reads.push('room');
        return await find.call(room.viewings, roomRef);
    });
    const underWay = ['a', 'b', 'c', 'd'].map((viewingId) => first.watch(viewingId));
    first.watch('left').leave();
    const waiting = first.watch('waiting');
    const sent = first.send('ada', { n: 1 });
    lookups.resolve();
    await sent;
    await processes.until(() => [...underWay, waiting].every(({ closed }) => closed !== null));
    expect(reads).toEqual(['a', 'b', 'c', 'd', 'room', 'waiting']);
});

it('shows no view after one that arrived later', async () => {
    const { first } = processes;
    const viewer = first.watch('viewing-1');
    await vi.waitUntil(async () => {
        await first.send('ada', { n: 0 });
        await processes.settle();
        return viewer.frames.length > 0;
    });
    viewer.frames.length = 0;
    await processes.advance(1_000);

    const slowRead = Promise.withResolvers<void>();
    const { find } = room.viewings;
    const reads = vi.spyOn(room.viewings, 'find').mockImplementationOnce(async (roomRef) => {
        await slowRead.promise;
        return await find.call(room.viewings, roomRef);
    });
    const earlier = first.send('ada', { n: 1 });
    await first.learnOfChanges();
    await processes.until(() => reads.mock.calls.length > 1);
    await vi.waitUntil(async () => {
        await first.send('ada', { n: 2 });
        return viewer.frames.length > 0;
    });
    slowRead.resolve();
    await earlier;
    expect(new Set(viewer.frames)).toEqual(new Set(['{"kind":"view","view":{"n":2}}']));
});

it('reports once for each outage that a room cannot be read, and nothing of what the database said', async () => {
    const errorLog = recordErrorLog();
    const reads = vi.spyOn(room.viewings, 'find');
    for (let outage = 0; outage < 2; outage++) {
        reads.mockRejectedValueOnce(new Error('secret of the database'));
        reads.mockRejectedValueOnce(new Error('secret of the database'));
        await processes.first.send('ada', { n: 1 });
        await processes.first.send('ada', { n: 2 });
        await processes.first.send('ada', { n: 3 });
        await processes.advance(1_000);
    }
    expect(errorLog).toEqual([OUTAGE, OUTAGE]);
});

it('reports once that viewing ids cannot be looked up', async () => {
    const errorLog = recordErrorLog();
    vi.spyOn(room.viewings, 'findViewedRoom').mockRejectedValue(new Error('secret of the database'));
    const viewers = ['viewing-1', 'viewing-2'].map((viewingId) => processes.first.watch(viewingId));
    await processes.until(() => viewers.every(({ closed }) => closed?.code === 1013));
    expect(errorLog).toEqual([OUTAGE]);
});

it('reports the outage of a room, of another room and of the lookups each for itself', async () => {
    const errorLog = recordErrorLog();
    const { reader } = processes.first;
    const otherRoom = { ...PLAYERS_ROOM, groupId: 'other-room' };
    const outage = new Error('unreachable');
    const roomReads = vi.spyOn(room.viewings, 'find');
    const lookups = vi.spyOn(room.viewings, 'findViewedRoom');
    const failRead = async (roomRef: typeof PLAYERS_ROOM) => {
        roomReads.mockRejectedValueOnce(outage);
        await expect(reader.readNow(roomRef)).rejects.toBe(outage);
    };
    const failLookup = async () => {
        lookups.mockRejectedValueOnce(outage);
        await expect(reader.findRoom('viewing-1', () => true)).rejects.toBe(outage);
    };

    await failRead(PLAYERS_ROOM);
    expect(errorLog).toHaveLength(1);
    await failRead(otherRoom);
    expect(errorLog).toHaveLength(2);
    await failLookup();
    expect(errorLog).toHaveLength(3);

    await reader.readNow(otherRoom);
    await failRead(PLAYERS_ROOM);
    await failLookup();
    expect(errorLog).toHaveLength(3);
    await reader.findRoom('viewing-1', () => true);
    await failRead(PLAYERS_ROOM);
    expect(errorLog).toHaveLength(3);
    await failRead(otherRoom);
    await failLookup();
    expect(errorLog).toEqual(Array(5).fill(OUTAGE));
});

it('reports once that a watched room cannot be read, keeps its viewers, and reads it again', async () => {
    const errorLog = recordErrorLog();
    const viewer = processes.first.watch('viewing-1');
    await vi.waitUntil(async () => {
        await processes.first.send('ada', { n: 1 });
        await processes.settle();
        return viewer.frames.length > 0;
    });
    const reads = vi.spyOn(room.viewings, 'find');
    reads.mockRejectedValueOnce(new Error('unreachable')).mockRejectedValueOnce(new Error('unreachable'));
    for (let check = 1; check <= 3; check++) {
        await processes.advance(10_000);
        await processes.until(() => reads.mock.calls.length >= check);
    }
    expect(errorLog).toEqual([OUTAGE]);
    expect(viewer.closed).toBeNull();
});
