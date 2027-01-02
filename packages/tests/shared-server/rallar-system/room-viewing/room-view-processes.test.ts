import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { startRoomViewProcesses, type RoomViewProcesses } from './room-view-processes.ts';
import { createRoomViewingFixture, type RoomViewingFixture } from './room-viewing-fixture.ts';

const ENDED = { code: 4410, reason: 'viewing-ended' };
const PAUSED = '{"kind":"paused"}';

let room: RoomViewingFixture;
let processes: RoomViewProcesses;
beforeEach(async () => {
    room = await createRoomViewingFixture({ ada: 'owner', ben: 'member', eve: 'spectator' });
    processes = await startRoomViewProcesses(room);
    await room.agree('ada');
    await room.agree('ben');
});
afterEach(async () => {
    processes.first.audience.stop();
    processes.second.audience.stop();
    await room.storage.close();
});

const readViewingId = async () => (await room.readStored())!.viewingId;

/** One viewer at each process, once both have learned that the viewing is open. */
async function watchAtBoth() {
    const { first, second } = processes;
    const reads = [first, second].map(({ reader }) => vi.spyOn(reader, 'isOpen'));
    const viewers = [first, second].map((process) => process.watch('viewing-1'));
    await processes.until(() => reads.every(({ mock }) => mock.results.length > 0));
    reads.forEach((read) => read.mockRestore());
    return viewers;
}

it('shows a view to the viewers at both processes and tells them nothing but the view', async () => {
    const viewers = await watchAtBoth();
    await processes.first.send('ada', { score: '1-0' });
    await processes.settle();
    expect(viewers.map(({ frames }) => frames)).toEqual([['{"kind":"view","view":{"score":"1-0"}}'], ['{"kind":"view","view":{"score":"1-0"}}']]);
});

it('gives a viewer who comes later the newest view at once, and nothing once it is old', async () => {
    await watchAtBoth();
    await processes.first.send('ada', { score: '1-0' });
    await processes.first.send('ada', { score: '1-1' });
    await processes.settle();
    for (const process of [processes.first, processes.second]) {
        expect(process.watch('viewing-1').frames).toEqual(['{"kind":"view","view":{"score":"1-1"}}']);
    }
    await processes.advance(10_000);
    expect(processes.first.watch('viewing-1').frames).toEqual([PAUSED]);
});

it('says every ten seconds that an open viewing is paused while nobody sends, and shows the next view at once', async () => {
    const viewers = await watchAtBoth();
    for (let word = 1; word <= 3; word++) {
        await processes.advance(10_000);
        await processes.until(() => viewers.every(({ frames }) => frames.length === word));
    }
    await processes.first.send('ada', { score: '1-0' });
    await processes.settle();
    expect(viewers.map(({ frames, closed }) => ({ frames, closed }))).toEqual(
        viewers.map(() => ({ frames: [PAUSED, PAUSED, PAUSED, '{"kind":"view","view":{"score":"1-0"}}'], closed: null }))
    );
});

it('says nothing of a pause while views arrive', async () => {
    const [viewer] = await watchAtBoth();
    for (let second = 0; second < 30; second += 3) {
        await processes.first.send('ada', { second });
        await processes.advance(3_000);
        await processes.settle();
    }
    expect(viewer.frames).toHaveLength(10);
    expect(viewer.frames).not.toContain(PAUSED);
});

describe('no view reaches a viewer', () => {
    it.each([
        ['a spectator', 'eve', 'match-1'],
        ['a session that is nobody in the room', 'mallory', 'match-1'],
        ['a player about another subject', 'ada', 'match-2']
    ])('from %s', async (_, sessionId, subjectId) => {
        const viewers = await watchAtBoth();
        await processes.first.send(sessionId, { score: '9-9' }, subjectId);
        await processes.settle();
        expect(viewers.map(({ frames }) => frames)).toEqual([[], []]);
    });

    it('once a player who has not agreed came in, until that player agrees too', async () => {
        await room.changeMember('eve', { status: 'active', role: 'member' });
        const viewers = await watchAtBoth();
        await processes.until(() => viewers.every(({ frames }) => frames.length > 0));
        await processes.first.send('ada', { score: '1-0' });
        await processes.settle();
        expect(viewers.map(({ frames }) => frames)).toEqual([[PAUSED], [PAUSED]]);

        await room.agree('eve');
        await processes.learnOfChanges();
        await processes.advance(1_000);
        await vi.waitUntil(async () => {
            await processes.first.send('ada', { score: '1-0' });
            await processes.settle();
            return viewers.every(({ frames }) => frames.length > 1);
        });
        expect(viewers.map(({ frames, closed }) => [frames[1], closed])).toEqual(
            viewers.map(() => ['{"kind":"view","view":{"score":"1-0"}}', null])
        );
    });
});

it('tells the viewers at both processes promptly that a newcomer paused the viewing, and forgets the view', async () => {
    const viewers = await watchAtBoth();
    await processes.first.send('ada', { score: '1-0' });
    await room.changeMember('eve', { status: 'active', role: 'member' });
    await processes.learnOfChanges();
    await processes.advance(250);
    await processes.until(() => viewers.every(({ frames }) => frames.at(-1) === PAUSED));
    expect(processes.first.watch('viewing-1').frames).toEqual([PAUSED]);
});

describe('a withdrawal', () => {
    it('closes the viewers at both processes promptly, although the link between them is down', async () => {
        const viewers = await watchAtBoth();
        processes.cluster.sockets.freeze('link://00000000-0000-4000-8000-00000000000b');
        await room.withdraw('ben');
        await processes.learnOfChanges();
        await processes.advance(250);
        await processes.until(() => viewers.every(({ closed }) => closed !== null));
        expect(viewers.map(({ closed }) => closed)).toEqual([ENDED, ENDED]);
    });

    it('closes them within ten seconds although no notice of it arrives', async () => {
        const viewers = await watchAtBoth();
        await room.withdraw('ben');
        await processes.advance(10_000);
        await processes.until(() => viewers.every(({ closed }) => closed !== null));
        expect(viewers.map(({ closed }) => closed)).toEqual([ENDED, ENDED]);
    });

    it('lets no view pass beyond a second, although no notice of it arrives', async () => {
        const viewers = await watchAtBoth();
        await processes.first.send('ada', { score: '1-0' });
        await processes.settle();
        await room.withdraw('ben');
        await processes.advance(1_000);
        await processes.first.send('ada', { score: '1-1' });
        await processes.settle();
        expect(viewers.map(({ frames }) => frames)).toEqual(viewers.map(() => ['{"kind":"view","view":{"score":"1-0"}}']));
    });

    it('leaves the old id without views when the players agree again', async () => {
        const [viewer] = await watchAtBoth();
        await room.withdraw('ben');
        await room.agree('ben');
        await processes.advance(1_000);
        await processes.first.send('ada', { score: '2-0' });
        await processes.settle();
        expect(viewer.frames).toEqual([]);
        expect(await readViewingId()).not.toBe('viewing-1');
    });
});

it('closes a viewer of an id that has ended exactly as one of an id that never was', async () => {
    await room.withdraw('ben');
    const viewers = ['viewing-1', 'viewing-never', '%00\u0000'].map((viewingId) => processes.first.watch(viewingId));
    await processes.until(() => viewers.every(({ closed }) => closed !== null));
    expect(viewers.map(({ frames, closed }) => ({ frames, closed }))).toEqual(viewers.map(() => ({ frames: [], closed: ENDED })));
});

it('closes the viewers of a room that is deleted', async () => {
    const viewers = await watchAtBoth();
    await room.deleteRoom();
    await processes.advance(10_000);
    await processes.until(() => viewers.every(({ closed }) => closed !== null));
    expect(viewers.map(({ closed }) => closed)).toEqual([ENDED, ENDED]);
});

it('goes on at one process when the link to the other is down', async () => {
    const [near, far] = await watchAtBoth();
    processes.cluster.sockets.freeze('link://00000000-0000-4000-8000-00000000000b');
    await processes.first.send('ada', { score: '1-0' });
    await processes.settle();
    expect([near.frames.length, far.frames.length]).toEqual([1, 0]);
});

it('reads the room once a second for the views and once for all viewers, and nothing for a viewer more', async () => {
    const { first } = processes;
    const readRooms: string[] = [];
    const { readSnapshotWithAuthorityGuard } = room.groups;
    vi.spyOn(room.groups, 'readSnapshotWithAuthorityGuard').mockImplementation((roomRef, ...rest) => {
        readRooms.push(roomRef.groupId);
        return readSnapshotWithAuthorityGuard.call(room.groups, roomRef, ...rest);
    });
    await Promise.all([first.send('ada', { n: 1 }), first.send('ada', { n: 2 }), first.send('ben', { n: 3 })]);
    await first.send('ada', { n: 4 });
    expect(readRooms).toEqual([PLAYERS_ROOM.groupId]);
    const viewers = Array.from({ length: 50 }, () => first.watch('viewing-1'));
    await processes.until(() => readRooms.length > 1);
    await processes.advance(5_000);
    await first.send('ada', { n: 5 });
    await vi.waitUntil(() => viewers.every(({ frames }) => frames.length > 0));
    expect(readRooms).toEqual(Array.from({ length: 3 }, () => PLAYERS_ROOM.groupId));
});
