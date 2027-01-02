import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { describe, expect, it } from 'vitest';

import { openRoom, play, upTo, valuesOf } from './play-simulated-move-list.ts';
import { MemoryStorage, type SimulatedMoveListRoom } from './simulated-move-list-room.ts';

const TWO = ['ada', 'ben'];
const FOUR = ['ada', 'ben', 'cy', 'dan'];

/** Ada plays and hosts, and everyone holds the moves. */
async function openPlayedRoom(names: readonly string[], moves = 4): Promise<SimulatedMoveListRoom> {
    const room = await openRoom(names);
    await play(room, names, [1, moves]);
    await room.advance(1_000);
    return room;
}

async function expectSameList(room: SimulatedMoveListRoom, values: readonly ApiJsonValue[]): Promise<void> {
    await room.advance(1_000);
    for (const name of room.browsers.keys()) {
        expect(valuesOf(room, name)).toEqual(values);
        expect(room.browser(name).last).toMatchObject({ status: 'current', list: { lastNumber: values.length } });
    }
}

/** How long after `sinceMs` the player's next move is accepted when its page sends it again until then. */
async function measureNextMoveMs(room: SimulatedMoveListRoom, name: string, number: number): Promise<number> {
    const sinceMs = room.timers.nowMs();
    let answer = await room.answer(room.browser(name).append(number, `move ${number}`));
    while (answer.status === 'unanswered') {
        answer = await room.answer(room.browser(name).append(number, `move ${number}`));
    }
    expect(answer).toMatchObject({ status: 'appended', move: { number } });
    return room.timers.nowMs() - sinceMs;
}

describe.each([{ names: TWO }, { names: FOUR }])('a host that plays and stays away from $names.length players', ({ names }) => {
    it('is replaced after its minute, and the next move counts within two seconds more', async () => {
        const room = await openPlayedRoom(names);
        room.vanish('ada');
        const waitedMs = await measureNextMoveMs(room, 'ben', 5);
        expect(waitedMs).toBeGreaterThanOrEqual(60_000);
        expect(waitedMs).toBeLessThan(62_000);
        await expectSameList(room, upTo(5));
    });

    it.each([
        { name: 'with what its tab kept', isKept: true },
        { name: 'with an empty tab', isKept: false }
    ])('returns as a player and plays on, $name', async ({ isKept }) => {
        const room = await openPlayedRoom(names);
        const tab = room.vanish('ada');
        await room.advance(70_000);
        await play(room, ['ben'], [5, 5]);
        room.return('ada', isKept ? tab : new MemoryStorage());
        await room.advance(2_000);
        expect(room.hostName).not.toBe('ada');
        await play(room, names, [6, 9]);
        room.reload('ada');
        await room.advance(2_000);
        await play(room, names, [10, 12]);
        await expectSameList(room, upTo(12));
    });

    it.each([
        { name: 'just before its minute is over', awayMs: 59_900 },
        { name: 'when its minute is over and nobody took its place', awayMs: 60_500 },
        { name: 'while another player takes its place', awayMs: 61_010 },
        { name: 'just after another player took its place', awayMs: 61_060 },
        { name: 'once the next host runs the list', awayMs: 62_000 }
    ])('goes on with every move when it returns $name', async ({ awayMs }) => {
        const room = await openPlayedRoom(names);
        const tab = room.vanish('ada');
        await room.advance(awayMs);
        room.return('ada', tab);
        await room.advance(8_000);
        await play(room, names, [5, 9]);
        await expectSameList(room, upTo(9));
    });

    it('goes on when everyone was away and only another player returns, then the host too', async () => {
        const room = await openPlayedRoom(names);
        const tabs = new Map(names.map((name) => [name, room.vanish(name)]));
        await room.advance(120_000);
        room.return('ben', tabs.get('ben')!);
        await room.advance(3_000);
        expect(room.hostName).toBe('ben');
        await play(room, ['ben'], [5, 6]);
        room.return('ada', tabs.get('ada')!);
        await room.advance(3_000);
        await play(room, TWO, [7, 8]);
        await expectSameList(room, upTo(8));
    });

    it('goes on when everyone was away and all return at once', async () => {
        const room = await openPlayedRoom(names);
        const tabs = names.map((name) => [name, room.vanish(name)] as const);
        await room.advance(120_000);
        tabs.forEach(([name, tab]) => room.return(name, tab));
        await room.advance(8_000);
        await play(room, names, [5, 9]);
        await expectSameList(room, upTo(9));
    });
});

describe('a move that only the absent host and one other browser hold', () => {
    /** Ben and Ada have the fifth move. Cy and Dan heard nothing of it. */
    async function openDividedRoom(): Promise<SimulatedMoveListRoom> {
        const room = await openPlayedRoom(FOUR);
        room.carry = ({ from, to }) => from === 'ada' && to !== 'ben' ? [] : [10];
        await play(room, ['ben'], [5, 5]);
        return room;
    }

    it('reaches the next host from the browser that is still there', async () => {
        const room = await openDividedRoom();
        room.vanish('ada');
        room.carry = () => [10];
        await room.advance(70_000);
        await play(room, ['ben', 'cy', 'dan'], [6, 8]);
        await expectSameList(room, upTo(8));
    });

    it.each(['ada', 'ben'])('reaches a next host that took no change yet when %s brings it back', async (returning) => {
        const room = await openDividedRoom();
        const tabs = { ada: room.vanish('ada'), ben: room.vanish('ben') };
        room.carry = () => [10];
        await room.advance(70_000);
        expect(['cy', 'dan']).toContain(room.hostName);
        await expectSameList(room, upTo(4));
        room.return(returning, tabs[returning as keyof typeof tabs]);
        await room.advance(8_000);
        await expectSameList(room, upTo(5));
        await play(room, ['cy', 'dan', returning], [6, 8]);
        await expectSameList(room, upTo(8));
    });
});

describe('a host whose page stood still', () => {
    /** Ben asked the frozen Ada for the fifth move, then made it under the next host. */
    async function openFrozenRoom(): Promise<SimulatedMoveListRoom> {
        const room = await openPlayedRoom(TWO);
        room.freeze('ada');
        const unanswered = room.browser('ben').append(5, 'move 5');
        expect(await room.answer(unanswered)).toEqual({ status: 'unanswered' });
        await room.advance(120_000);
        expect(room.hostName).toBe('ben');
        await play(room, ['ben'], [5, 6]);
        return room;
    }

    it('takes no change it had been sent before it learns who hosts now', async () => {
        const room = await openFrozenRoom();
        await room.browser('ada').runAgain();
        room.restoreSession('ada');
        await room.advance(8_000);
        await play(room, TWO, [7, 9]);
        await expectSameList(room, upTo(9));
    });

    it('makes no move of its own player under its old appointment', async () => {
        const room = await openFrozenRoom();
        const ada = room.browser('ada');
        const early = ada.append(5, 'too late');
        await ada.runAgain();
        room.restoreSession('ada');
        expect(await room.answer(early)).toEqual({ status: 'refused', code: 'number-conflict' });
        await play(room, TWO, [7, 8]);
        await expectSameList(room, upTo(8));
    });

    it('shows that it no longer knows the list as soon as the person is back', async () => {
        const room = await openFrozenRoom();
        const ada = room.browser('ada');
        ada.events!.pageActivated();
        expect(ada.last.status).toBe('stale');
        await ada.runAgain();
        room.restoreSession('ada');
        await room.advance(8_000);
        await expectSameList(room, upTo(6));
    });

    it('hosts on when it ran again before its lease ended', async () => {
        const room = await openPlayedRoom(TWO);
        room.freeze('ada');
        await room.advance(30_000);
        await room.browser('ada').runAgain();
        await play(room, TWO, [5, 7]);
        expect(room.hostName).toBe('ada');
        await expectSameList(room, upTo(7));
    });
});
