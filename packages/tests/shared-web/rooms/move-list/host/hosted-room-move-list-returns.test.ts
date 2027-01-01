import { describe, expect, it } from 'vitest';

import { openRoom, openWatchedRoom, play, playLong, upTo, valuesOf } from './play-simulated-move-list.ts';
import { MemoryStorage, type SimulatedMoveListRoom } from './simulated-move-list-room.ts';

interface ShorterList {
    readonly room: SimulatedMoveListRoom;
    /** The tab of Ben, who is away and alone has what was played after the third move. */
    readonly tab: MemoryStorage;
}

/** Ada hosts on with the three moves that Cy gave her, after her own tab kept nothing. Ben alone has what `playOn` adds. */
async function openShorterList(
    playOn: (room: SimulatedMoveListRoom) => Promise<void> = (room) => play(room, ['ben'], [4, 4])
): Promise<ShorterList> {
    const room = await openRoom(['ada', 'ben', 'cy']);
    await play(room, ['ada', 'ben', 'cy'], [1, 3]);
    await room.advance(1_000);
    room.carry = ({ from, to }) => from === 'ada' && to === 'cy' ? [] : [10];
    await playOn(room);
    const tab = room.vanish('ben');
    room.vanish('ada');
    room.carry = () => [10];
    await room.advance(1_000);
    room.return('ada', new MemoryStorage());
    await room.advance(8_000);
    expect(room.browser('ada').last).toMatchObject({ status: 'current', list: { lastNumber: 3 } });
    return { room, tab };
}

describe('a player whose connection comes back', () => {
    it('is told the list is out of date until the host answered again, and gets what it missed', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        const ben = room.browser('ben');
        room.carry = ({ from, to }) => from === 'ben' || to === 'ben' ? [] : [10];
        room.disconnect('ben');
        expect(ben.last.status).toBe('stale');
        await play(room, ['ada', 'cy'], [1, 2]);
        await room.advance(20_000);
        room.reconnect('ben');
        await room.advance(2_000);
        expect(ben.last.status).toBe('stale');
        room.carry = () => [10];
        await room.advance(10_000);
        expect(ben.last).toMatchObject({ status: 'current', list: { lastNumber: 2 } });
        expect(valuesOf(room, 'ben')).toEqual(upTo(2));
    });

    it('hears from the host where the list is, also when its own page noticed nothing', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        room.carry = ({ to }) => to === 'ben' ? [] : [10];
        room.loseSession('ben');
        await play(room, ['ada', 'cy'], [1, 2]);
        await room.advance(20_000);
        room.carry = () => [10];
        room.restoreSession('ben');
        await room.advance(5_000);
        expect(valuesOf(room, 'ben')).toEqual(upTo(2));
    });
});

describe('a starting host', () => {
    it('waits five seconds for a browser that does not run the list, however often another one asks meanwhile', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        await play(room, ['ada', 'ben'], [1, 2]);
        room.browser('cy').list.close();
        const ada = room.reload('ada');
        for (let waitedMs = 0; waitedMs < 4_500; waitedMs += 500) {
            room.browser('ben').events!.pageActivated();
            await room.advance(500);
        }
        expect(ada.last.status).toBe('stale');
        await room.advance(1_000);
        expect(ada.last).toMatchObject({ status: 'current', list: { lastNumber: 2 } });
    });
});

describe('a host that asks again', () => {
    it('sends its move again under the same request after the other browsers were out of reach for long', async () => {
        const room = await openRoom(['ada', 'ben']);
        room.carry = ({ from }) => from === 'ada' ? [] : [10];
        expect(await room.answer(room.browser('ada').append(1, 'move 1'))).toEqual({ status: 'unanswered' });
        await room.advance(120_000);
        room.carry = () => [10];
        expect(await room.answer(room.browser('ada').append(1, 'move 1'))).toMatchObject({ status: 'appended', move: { number: 1 } });
        expect(valuesOf(room, 'ben')).toEqual(upTo(1));
    });
});

describe('a browser that returns to a host with an older copy', () => {
    it('gives the host the end of the game that the host did not hear of', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        const adaTab = room.vanish('ada');
        await room.advance(75_000);
        expect(room.browser('ben').last.status).toBe('ended');
        const benTab = room.vanish('ben');
        room.return('ada', adaTab);
        await room.advance(75_000);
        expect(room.hostName).toBe('ada');
        room.return('ben', benTab);
        await room.advance(8_000);
        for (const name of ['ada', 'ben']) {
            expect(room.browser(name).last).toMatchObject({ status: 'ended', list: { lastNumber: 2 } });
        }
    });

    it('gives the host the moves that the host lacks while the host has taken no change', async () => {
        const { room, tab } = await openShorterList();
        room.return('ben', tab);
        await room.advance(8_000);
        for (const name of ['ada', 'ben', 'cy']) {
            expect(valuesOf(room, name)).toEqual(upTo(4));
            expect(room.browser(name).last).toMatchObject({ status: 'current', list: { lastNumber: 4 } });
        }
    });

    it('shows what it lost when the host has taken a change since', async () => {
        const { room, tab } = await openShorterList();
        expect(await room.answer(room.browser('cy').append(4, 'another move 4'))).toMatchObject({ status: 'appended' });
        const ben = room.return('ben', tab);
        await room.advance(8_000);
        expect(ben.last).toMatchObject({ status: 'diverged', list: { lastNumber: 4 }, lostMoves: [{ number: 4, value: 'move 4' }] });
        expect(valuesOf(room, 'cy')).toEqual([...upTo(3), 'another move 4']);
    });
});

describe('a browser that holds more than a host which took no change yet', () => {
    async function expectEveryMove(room: SimulatedMoveListRoom, count: number): Promise<void> {
        for (const name of room.browsers.keys()) {
            expect(room.browser(name).last).toMatchObject({ status: 'current', list: { lastNumber: count } });
            expect(room.browser(name).moves).toHaveLength(count);
        }
    }

    it('keeps its list while it gives it in many frames over a slow way', async () => {
        const { room, tab } = await openShorterList((opened) => playLong(opened, ['ben'], [4, 124]));
        room.carry = () => [150];
        room.return('ben', tab);
        await room.advance(15_000);
        await expectEveryMove(room, 124);
    });

    it('keeps its list when its frames come before the news that it is back', async () => {
        const { room, tab } = await openShorterList();
        room.roomEventDelay = (to) => to === 'ada' ? 300 : 10;
        room.return('ben', tab);
        await room.advance(8_000);
        await expectEveryMove(room, 4);
    });

    it('keeps its list when its session ends and returns while it gives it', async () => {
        const { room, tab } = await openShorterList();
        room.carry = ({ from, frame }) => from === 'ben' && frame.kind === 'part' ? [200] : [10];
        room.return('ben', tab);
        await room.advance(100);
        room.loseSession('ben');
        await room.advance(1_000);
        room.restoreSession('ben');
        await room.advance(8_000);
        await expectEveryMove(room, 4);
    });

    it('keeps its list when nothing of it arrives for longer than the host waits', async () => {
        const { room, tab } = await openShorterList();
        let heard = 0;
        room.carry = ({ from }) => from === 'ben' && ++heard > 1 ? [] : [10];
        room.return('ben', tab);
        await room.advance(8_000);
        expect(room.browser('ada').last).toMatchObject({ status: 'current', list: { lastNumber: 3 } });
        expect(room.browser('ben').last.status).toBe('stale');
        room.carry = () => [10];
        await room.advance(15_000);
        await expectEveryMove(room, 4);
    });

    it('does not keep the host busy when its list never arrives', async () => {
        const { room, tab } = await openShorterList();
        room.carry = ({ from, frame }) => from === 'ben' && frame.kind === 'part' ? [] : [10];
        room.return('ben', tab);
        let staleMs = 0;
        for (let waitedMs = 0; waitedMs < 40_000; waitedMs += 500) {
            await room.advance(500);
            staleMs += room.browser('ada').last.status === 'stale' ? 500 : 0;
        }
        expect(staleMs).toBeLessThan(6_000);
        expect(await room.answer(room.browser('cy').append(4, 'another move 4'))).toMatchObject({ status: 'appended' });
    });

    it('does not keep the host busy when an entry of its list is missing', async () => {
        const { room, tab } = await openShorterList((opened) => play(opened, ['ben'], [4, 6]));
        const ben = room.return('ben', tab);
        const ada = room.browser('ada');
        room.carry = ({ from, to, frame }) => {
            if (from !== 'ben' || to !== 'ada' || frame.kind !== 'part') {
                return [10];
            }
            const broken = { ...frame, entries: frame.entries.toSpliced(1, 1) };
            room.timers.schedule(() => ada.hear!(broken, { sessionId: 'ben', route: 'direct' }), 10);
            return [];
        };
        let staleMs = 0;
        for (let waitedMs = 0; waitedMs < 40_000; waitedMs += 500) {
            await room.advance(500);
            staleMs += ada.last.status === 'stale' ? 500 : 0;
        }
        expect(staleMs).toBeLessThan(6_000);
        expect(ben.last.status).toBe('diverged');
        expect(await room.answer(room.browser('cy').append(4, 'another move 4'))).toMatchObject({ status: 'appended' });
    });

    it('keeps its list when the first of it arrives after the host went on', async () => {
        const { room, tab } = await openShorterList();
        room.carry = ({ from, frame }) => from === 'ben' && frame.kind === 'part' ? [] : [10];
        room.return('ben', tab);
        await room.advance(12_000);
        expect(room.browser('ada').last).toMatchObject({ status: 'current', list: { lastNumber: 3 } });
        room.carry = () => [10];
        await room.advance(15_000);
        await expectEveryMove(room, 4);
    });

    it('keeps its list when each frame of it takes longer than the host waits', async () => {
        const { room, tab } = await openShorterList((opened) => playLong(opened, ['ben'], [4, 124]));
        room.carry = ({ from, frame }) => [from === 'ben' && frame.kind === 'part' ? 6_000 : 10];
        room.return('ben', tab);
        await room.advance(120_000);
        await expectEveryMove(room, 124);
    });

    it('keeps its list when the host answers its opening first', async () => {
        const { room, tab } = await openShorterList((opened) => play(opened, ['ben'], [4, 5]));
        expect(await room.answer(room.browser('cy').append(4, 'another move 4'))).toMatchObject({ status: 'appended' });
        room.reload('ada');
        await room.advance(8_000);
        room.carry = ({ from, frame }) => from === 'ben' && frame.kind === 'have' ? [] : [10];
        const ben = room.return('ben', tab);
        void ben.change({ action: 'open', listId: 'list-1', rulesId: 'rules@1' }, 'open-again-by-ben-00000');
        await room.advance(500);
        room.carry = () => [10];
        await room.advance(15_000);
        expect(ben.last).toMatchObject({ status: 'current', list: { lastNumber: 5 } });
        expect(valuesOf(room, 'ben')).toEqual(upTo(5));
        for (const name of ['ada', 'cy']) {
            expect(room.browser(name).last).toMatchObject({ status: 'diverged', lostMoves: [{ number: 4, value: 'another move 4' }] });
        }
    });

    it('keeps its list when the host learns only from another player that it has a seat', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        room.join('dan');
        await room.advance(1_000);
        room.carry = ({ to }) => to === 'cy' ? [] : [10];
        await room.answer(room.browser('ben').report(0, 'a draw'));
        expect(await room.answer(room.browser('ben').open('list-2'))).toMatchObject({ status: 'opened' });
        await room.advance(1_000);
        room.carry = ({ to }) => to === 'cy' || to === 'ben' ? [] : [10];
        const move = { action: 'append', listId: 'list-2', expectedNumber: 1, value: 'of list 2' } as const;
        expect(await room.answer(room.browser('dan').change(move, 'append-to-list-2-00000'))).toMatchObject({ status: 'appended' });
        const [danTab, benTab] = [room.vanish('dan'), room.vanish('ben')];
        room.vanish('ada');
        room.carry = () => [10];
        await room.advance(1_000);
        room.return('ada', new MemoryStorage());
        await room.advance(8_000);
        expect(room.browser('ada').last).toMatchObject({ status: 'current', list: { listId: 'list-1' } });
        room.carry = ({ from, frame }) => [from === 'ben' && frame.kind === 'part' || from === 'dan' && frame.kind === 'have' ? 100 : 10];
        room.return('ben', benTab);
        room.return('dan', danTab);
        await room.advance(15_000);
        for (const name of room.browsers.keys()) {
            expect(room.browser(name).last).toMatchObject({ status: 'current', list: { listId: 'list-2', lastNumber: 1 } });
        }
    });
});

describe('a browser that holds more than its host may take from it', () => {
    it('shows the host’s list and what it lost when it has no seat in that list', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        await room.answer(room.browser('ben').report(2, 'a draw'));
        await room.advance(1_000);
        const dan = room.join('dan');
        await room.advance(1_000);
        room.carry = ({ to }) => to === 'ben' ? [] : [10];
        expect(await room.answer(dan.open('list-2'))).toMatchObject({ status: 'opened' });
        const move = { action: 'append', listId: 'list-2', expectedNumber: 1, value: 'of list 2' } as const;
        expect(await room.answer(dan.change(move, 'append-to-list-2-00000'))).toMatchObject({ status: 'appended' });
        const tab = room.vanish('dan');
        room.vanish('ada');
        room.carry = () => [10];
        room.return('ada', new MemoryStorage());
        await room.advance(8_000);
        const returned = room.return('dan', tab);
        await room.advance(8_000);
        for (const name of ['ada', 'ben']) {
            expect(room.browser(name).last).toMatchObject({ status: 'current', list: { listId: 'list-1', lastNumber: 2 } });
        }
        expect(returned.last).toMatchObject({ status: 'diverged', list: { listId: 'list-1' }, lostMoves: [{ value: 'of list 2' }] });
    });

    it('does not call its copy current when it watched and the host has no list', async () => {
        const room = await openRoom(['ada', 'ben'], ['eve']);
        await play(room, ['ada', 'ben'], [1, 2]);
        await room.advance(1_000);
        room.leave('ben');
        room.reload('ada', new MemoryStorage());
        await room.advance(120_000);
        const { length } = room.carried;
        await room.advance(60_000);
        expect(room.carried.length).toBe(length);
        expect(room.browser('ada').last).toMatchObject({ status: 'current', list: null });
        expect(room.browser('eve').last).toMatchObject({ status: 'stale' });
        expect(await room.answer(room.browser('ada').open('list-2'))).toMatchObject({ status: 'opened' });
        await room.advance(1_000);
        expect(room.browser('eve').last).toMatchObject({ status: 'diverged', list: { listId: 'list-2' } });
    });

    it('shows that reports are missing when the same report was made again in between', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        await play(room, ['ada', 'ben', 'cy'], [1, 2]);
        await room.advance(1_000);
        room.carry = ({ from, to }) => from === 'ada' && to === 'cy' ? [] : [10];
        void room.browser('cy').report(2, 'a draw');
        await room.advance(500);
        await room.answer(room.browser('ben').report(2, 'a draw'));
        const tab = room.vanish('ben');
        room.vanish('ada');
        room.reload('cy');
        room.carry = () => [10];
        room.return('ada', new MemoryStorage());
        await room.advance(8_000);
        expect(await room.answer(room.browser('cy').report(2, 'a draw'))).toMatchObject({ status: 'reported' });
        const ben = room.return('ben', tab);
        await room.advance(8_000);
        expect(room.browser('cy').last).toMatchObject({ status: 'current', list: { result: { reports: [{ seat: 3 }] } } });
        expect(ben.last).toMatchObject({ status: 'diverged', lostMoves: [], list: { result: { reports: [{ seat: 3 }] } } });
    });

    it('is current again once the host has what it lost', async () => {
        const room = await openWatchedRoom(['ben', 'cy']);
        await play(room, ['ben', 'cy'], [1, 2]);
        await room.advance(1_000);
        room.join('dan');
        await room.advance(1_000);
        room.carry = ({ from, to }) => from === 'ada' && to === 'cy' ? [] : [10];
        await play(room, ['ben'], [3, 3]);
        const danTab = room.vanish('dan');
        const benTab = room.vanish('ben');
        room.vanish('ada');
        room.carry = () => [10];
        room.return('ada', new MemoryStorage());
        await room.advance(8_000);
        room.return('dan', danTab);
        await room.advance(2_000);
        expect(room.browser('dan').last).toMatchObject({ status: 'diverged', lostMoves: [{ number: 3 }] });
        room.return('ben', benTab);
        await room.advance(8_000);
        for (const name of ['ada', 'ben', 'cy', 'dan']) {
            expect(room.browser(name).last).toMatchObject({ status: 'current', list: { lastNumber: 3 } });
        }
    });
});
