import { describe, expect, it } from 'vitest';

import { openRoom, play, upTo, valuesOf } from './play-simulated-move-list.ts';
import { MemoryStorage, type SimulatedMoveListRoom } from './simulated-move-list-room.ts';

interface ShorterList {
    readonly room: SimulatedMoveListRoom;
    /** The tab of Ben, who is away and alone has the fourth move. */
    readonly tab: MemoryStorage;
}

/** Ada hosts on with the three moves that Cy gave her, after her own tab kept nothing. */
async function openShorterList(): Promise<ShorterList> {
    const room = await openRoom(['ada', 'ben', 'cy']);
    await play(room, ['ada', 'ben', 'cy'], [1, 3]);
    await room.advance(1_000);
    room.carry = ({ from, to }) => from === 'ada' && to === 'cy' ? [] : [10];
    await play(room, ['ben'], [4, 4]);
    const tab = room.vanish('ben');
    room.vanish('ada');
    room.carry = () => [10];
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
