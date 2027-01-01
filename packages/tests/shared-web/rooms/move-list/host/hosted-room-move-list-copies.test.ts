import type { RoomMoveListFrame } from '@shared-web/browser/rooms/move-list/host/room-move-list-frame.ts';
import { addRoomMoveListEntries, toRoomMoveListLog, type RoomMoveListLog } from '@shared-web/browser/rooms/move-list/host/room-move-list-log.ts';
import { describe, expect, it } from 'vitest';

import { openRoom, openWatchedRoom, play, playLong, upTo, valuesOf } from './play-simulated-move-list.ts';
import { MemoryStorage, ROOM, SimulatedMoveListRoom } from './simulated-move-list-room.ts';

const OTHER_LIST = ['a move nobody made'];

/** A whole list that looks later than any other: one move, and the same report of both players. */
function createOtherList(room: SimulatedMoveListRoom, entryEpoch: number): RoomMoveListFrame.Part {
    const seats = [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }];
    const changes: readonly RoomMoveListLog.Change[] = [
        {
            kind: 'opening',
            hostPrincipalId: 'ada',
            list: {
                roomRef: ROOM,
                listId: 'list-1',
                rulesId: 'rules@1',
                seats,
                openedAtEpochMs: room.timers.nowMs(),
                lastNumber: 0,
                listBytes: 0,
                reports: []
            }
        },
        { kind: 'move', requestId: 'append-1-by-nobody-00000', move: { number: 1, seat: 1, acceptedAtEpochMs: 1, value: OTHER_LIST[0] } },
        { kind: 'report', report: { seat: 1, value: 'it is a draw' } },
        { kind: 'report', report: { seat: 2, value: 'it is a draw' } }
    ];
    const entries = changes.map((change, index) => ({ revision: 1_000 + index, epoch: entryEpoch, change }));
    return { kind: 'part', epoch: 1, after: null, entries, hasMore: false, lacks: null };
}

function toPosition({ entries }: RoomMoveListFrame.Part): RoomMoveListLog.Position {
    const log = addRoomMoveListEntries(toRoomMoveListLog(entries.slice(0, 1)), entries.slice(1));
    return { revision: entries.at(-1)!.revision, epoch: entries.at(-1)!.epoch, digest: log.digests.at(-1)! };
}

/** The player's page claims a later list, and gives it as often as the host asks for it. */
async function offer(room: SimulatedMoveListRoom, name: string, part: RoomMoveListFrame.Part): Promise<void> {
    const ada = room.browser('ada');
    const from = { sessionId: name, route: 'direct' } as const;
    ada.hear!({ kind: 'have', epoch: 1, have: toPosition(part), asks: false }, from);
    const sent = room.carried.length;
    ada.hear!(part, from);
    for (let waitedMs = 0; waitedMs < 8_000; waitedMs += 500) {
        await room.advance(500);
        if (room.carried.slice(sent).some(({ frame, to }) => frame.kind === 'have' && to === name)) {
            ada.hear?.(part, from);
        }
    }
}

describe('a list copy from another browser', () => {
    it.each(['eve', 'ben'])('changes nothing while the host already runs the list (from %s)', async (name) => {
        const room = await openRoom(['ada', 'ben'], ['eve']);
        await play(room, ['ada', 'ben'], [1, 2]);
        await offer(room, name, createOtherList(room, 1));
        for (const page of ['ada', 'ben']) {
            expect(valuesOf(room, page)).toEqual(upTo(2));
            expect(room.browser(page).last).toMatchObject({ status: 'current', list: { lastNumber: 2, result: null } });
        }
    });

    it('is taken by a starting host from a player, and not from a spectator or a player without a seat', async () => {
        const room = await openRoom(['ada', 'ben'], ['eve']);
        await play(room, ['ada', 'ben'], [1, 2]);
        room.carry = ({ to }) => to === 'ada' ? [] : [10];
        room.reload('ada');
        room.join('dan');
        await room.advance(100);
        await offer(room, 'eve', createOtherList(room, 1));
        await offer(room, 'dan', createOtherList(room, 1));
        room.carry = () => [10];
        await room.advance(8_000);
        expect(valuesOf(room, 'ada')).toEqual(upTo(2));

        room.carry = ({ to }) => to === 'ada' ? [] : [10];
        room.reload('ada', new MemoryStorage());
        await room.advance(100);
        await offer(room, 'ben', createOtherList(room, 1));
        expect(valuesOf(room, 'ada')).toEqual(OTHER_LIST);
    });

    it('is not taken by a starting host when it names a later appointment than its own', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        room.carry = ({ to }) => to === 'ada' ? [] : [10];
        room.reload('ada');
        await room.advance(100);
        await offer(room, 'ben', createOtherList(room, 2));
        expect(valuesOf(room, 'ada')).toEqual(upTo(2));
        expect(room.browser('ada').last.status).toBe('current');
    });

    it('still reaches a host that started without any list, after the host began to take changes', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 3]);
        room.carry = ({ to }) => to === 'ada' ? [] : [10];
        room.reload('ada', new MemoryStorage());
        await room.advance(10_000);
        room.carry = () => [10];
        room.browser('ben').events!.pageActivated();
        await room.advance(2_000);
        expect(valuesOf(room, 'ada')).toEqual(upTo(3));
        await play(room, ['ada', 'ben'], [4, 5]);
        expect(valuesOf(room, 'ben')).toEqual(upTo(5));
    });
});

describe('a browser that names a list which its host does not take', () => {
    /** Ada hosts without a list, and Ben's page does nothing but claim this one. */
    async function countFrames(entryEpoch: number, claimed: Partial<RoomMoveListLog.Position>): Promise<number> {
        const room = new SimulatedMoveListRoom(['ada', 'ben']);
        await room.advance(7_000);
        const part = createOtherList(room, entryEpoch);
        const claim = { kind: 'have', epoch: 1, have: { ...toPosition(part), ...claimed }, asks: false } as const;
        const from = { sessionId: 'ben', route: 'direct' } as const;
        room.carry = ({ frame, to }) => {
            if (to === 'ben') {
                room.timers.schedule(() => room.browser('ada').hear!(frame.kind === 'have' ? part : claim, from), 10);
            }
            return [];
        };
        room.browser('ada').hear!(claim, from);
        const before = room.carried.length;
        await room.advance(20_000);
        expect(room.browser('ada').last).toMatchObject({ status: 'current' });
        return room.carried.length - before;
    }

    it.each([
        { name: 'is of a later appointment', entryEpoch: 2, claimed: {} },
        { name: 'holds entries of a later appointment than the page says', entryEpoch: 2, claimed: { epoch: 1 } },
        { name: 'is shorter than the page says', entryEpoch: 1, claimed: { revision: 9_999 } }
    ])('ends the exchange when the list $name', async ({ entryEpoch, claimed }) => {
        expect(await countFrames(entryEpoch, claimed)).toBeLessThan(20);
    });
});

describe('two lists that differ behind a common part of several frames', () => {
    it('shows a host that returns to another one’s list what it lost, after a bounded exchange', async () => {
        const room = await openWatchedRoom(['ben', 'cy']);
        await playLong(room, ['ben', 'cy'], [1, 24]);
        room.carry = ({ from }) => from === 'ada' ? [] : [10];
        const unheard = room.browser('ben').append(25, 'only the first host has it');
        await room.advance(500);
        const tab = room.vanish('ada');
        room.carry = () => [10];
        await room.answer(unheard);
        await room.advance(75_000);
        expect(await room.answer(room.browser(room.hostName!).append(25, 'another move 25'))).toMatchObject({ status: 'appended' });
        const frames = room.carried.length;
        const ada = room.return('ada', tab);
        await room.advance(10_000);
        expect(room.carried.length - frames).toBeLessThan(60);
        expect(ada.last).toMatchObject({ status: 'diverged', lostMoves: [{ number: 25, value: 'only the first host has it' }] });
    });

    it('ends the exchange when a host without a list asks a browser that got only the first part of one', async () => {
        const room = await openRoom(['ada', 'ben']);
        await playLong(room, ['ada', 'ben'], [1, 48]);
        room.carry = ({ frame, to }) => to === 'ben' && frame.kind === 'part' && frame.after !== null ? [] : [10];
        room.reload('ben', new MemoryStorage());
        await room.advance(500);
        room.reload('ada', new MemoryStorage());
        const frames = room.carried.length;
        await room.advance(20_000);
        expect(room.carried.length - frames).toBeLessThan(60);
        expect(room.browser('ada').last).toMatchObject({ status: 'current', list: null });
    });

    it('gives a starting host the later list, after a bounded exchange', async () => {
        const room = await openRoom(['ada', 'ben']);
        await playLong(room, ['ada', 'ben'], [1, 24]);
        room.carry = ({ from }) => from === 'ada' ? [] : [10];
        void room.browser('ada').append(25, 'only this tab has it');
        await room.advance(500);
        const tab = room.vanish('ada');
        room.carry = () => [10];
        room.return('ada', new MemoryStorage());
        await room.advance(8_000);
        await playLong(room, ['ada', 'ben'], [25, 26]);
        const frames = room.carried.length;
        const ada = room.reload('ada', tab);
        await room.advance(10_000);
        expect(room.carried.length - frames).toBeLessThan(60);
        expect(ada.last).toMatchObject({ status: 'diverged', lostMoves: [{ number: 25, value: 'only this tab has it' }] });
        await playLong(room, ['ada', 'ben'], [27, 28]);
        expect(room.browser('ben').moves).toHaveLength(28);
    });
});
