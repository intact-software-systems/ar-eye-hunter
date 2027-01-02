import { ROOM_MOVE_LIST_LIMITS } from '@shared/api/room-move-lists/room-move-list.ts';
import { describe, expect, it, vi } from 'vitest';

import { openRoom, openWatchedRoom, play, upTo, valuesOf } from './play-simulated-move-list.ts';
import { MemoryStorage, SimulatedMoveListRoom, type CarriedFrame } from './simulated-move-list-room.ts';

describe('a list that a browser hosts', () => {
    it('opens, takes the moves of every player and agrees on the result, the same in every browser', async () => {
        const room = await openRoom(['ada', 'ben'], ['cy']);
        expect(room.hostName).toBe('ada');
        await play(room, ['ada', 'ben'], [1, 6]);
        expect(await room.answer(room.browser('ada').report(6, 'ben won'))).toMatchObject({ result: { status: 'unconfirmed' } });
        expect(await room.answer(room.browser('ben').report(6, 'ben won'))).toMatchObject({ result: { status: 'agreed' } });
        await room.advance(1_000);
        for (const name of ['ada', 'ben', 'cy']) {
            expect(valuesOf(room, name)).toEqual(upTo(6));
            expect(room.browser(name).last).toMatchObject({
                status: 'current',
                place: 'host',
                list: { lastNumber: 6, seats: [{ principalId: 'ada' }, { principalId: 'ben' }], result: { status: 'agreed' } }
            });
        }
    });

    it('refuses by the shared rule', async () => {
        const room = await openRoom(['ada', 'ben'], ['cy']);
        expect(await room.answer(room.browser('ben').append(3, 'early'))).toEqual({ status: 'refused', code: 'number-conflict' });
        expect(await room.answer(room.browser('cy').append(1, 'watching'))).toEqual({ status: 'refused', code: 'not-present-player' });
    });

    it('refuses a move that asks for alerts, which only the server can send', async () => {
        const room = await openRoom(['ada', 'ben']);
        const append = { action: 'append', listId: 'list-1', value: 'x', alertSeats: [2] } as const;
        expect(await room.answer(room.browser('ada').change({ ...append, expectedNumber: 1 }, 'an-alerting-request-1')))
            .toEqual({ status: 'refused', code: 'alerts-need-server' });
        expect(await room.answer(room.browser('ada').change(append, 'an-alerting-request-2')))
            .toEqual({ status: 'refused', code: 'alerts-need-server' });
        expect(valuesOf(room, 'ada')).toEqual([]);
        expect(await room.answer(room.browser('ada').append(1, 'x'))).toMatchObject({ status: 'appended', move: { value: 'x' } });
    });

    it('hides no values', async () => {
        const room = await openRoom(['ada', 'ben']);
        const deal = { action: 'deal', listId: 'list-1', expectedNumber: 1, values: ['a', 'b'], pass: null } as const;
        expect(await room.answer(room.browser('ben').change(deal, 'deal-request-number-0001'))).toEqual({ status: 'refused', code: 'server-only' });
        await expect(room.browser('ben').list.readShare()).rejects.toThrow(/deals no values/);
    });

    it('sends nothing and reads nothing from the server while no one plays', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        await room.advance(5_000);
        const frames = room.carried.length;
        await room.advance(300_000);
        expect(room.carried.length).toBe(frames);
        // Another player's lease end in this view is long past by now, and the player is still in the room.
        await play(room, ['ada', 'ben'], [3, 4]);
    });

    it('answers one request once, however often it is sent', async () => {
        const room = await openRoom(['ada', 'ben']);
        const ben = room.browser('ben');
        const first = await room.answer(ben.append(1, 'once', 'the-same-request-0001'));
        expect(await room.answer(ben.append(1, 'once', 'the-same-request-0001'))).toEqual(first);
        await expect(room.answer(ben.append(2, 'other', 'the-same-request-0001'))).rejects.toThrow(/already used/);
        const refused = await room.answer(ben.append(9, 'early', 'the-same-request-0002'));
        await play(room, ['ada', 'ben'], [2, 8]);
        expect(await room.answer(ben.append(9, 'early', 'the-same-request-0002'))).toEqual(refused);
        expect(valuesOf(room, 'ada')).toEqual(['once', ...upTo(8).slice(1)]);
    });
});

it('gives moves for any place that come at the same moment each a place of its own, once for each request', async () => {
    const names = ['ada', 'ben', 'cy'];
    const room = await openRoom(names);
    const append = (name: string, value = name) =>
        room.answer(room.browser(name).change({ action: 'append', listId: 'list-1', value }, `any-place-by-${name}-00000`));
    const outcomes = await Promise.all(names.map((name) => append(name)));
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['appended', 'appended', 'appended']);
    expect(await Promise.all(names.map((name) => append(name)))).toEqual(outcomes);
    for (const name of names) {
        await expect(append(name, 'other')).rejects.toThrow(/already used/);
    }
    await room.advance(1_000);
    expect(valuesOf(room, 'cy').toSorted()).toEqual(names);
});

describe('the reports of a full room', () => {
    const names = Array.from({ length: ROOM_MOVE_LIST_LIMITS.seats }, (_, index) => `player-${index + 1}`);
    const value = 'x'.repeat(ROOM_MOVE_LIST_LIMITS.resultBytes - 2);

    it('answers each player, also when the reports together pass the size of one message', async () => {
        const room = await openRoom(names);
        for (const [index, name] of names.entries()) {
            expect(await room.answer(room.browser(name).report(0, value))).toMatchObject({
                status: 'reported',
                result: { status: index + 1 === names.length ? 'agreed' : 'unconfirmed' }
            });
        }
    });

    it('answers an opening of the list that already holds all of them', async () => {
        const room = await openRoom(names);
        for (const name of names) {
            await room.answer(room.browser(name).report(0, value));
        }
        for (const name of names.slice(0, 2)) {
            const change = { action: 'open', listId: 'list-1', rulesId: 'rules@1' } as const;
            expect(await room.answer(room.browser(name).change(change, `open-again-by-${name}-00000`))).toMatchObject({
                status: 'opened',
                list: { listId: 'list-1', result: { status: 'agreed' } }
            });
        }
    });

    it('gives a report that is sent again its first answer', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        const first = await room.answer(room.browser('ben').report(0, 'a draw'));
        await room.answer(room.browser('cy').report(0, 'another result'));
        expect(await room.answer(room.browser('ben').report(0, 'a draw'))).toEqual(first);
    });
});

it('refuses a report that is sent again after another list replaced its own', async () => {
    const room = await openRoom(['ada', 'ben']);
    await room.answer(room.browser('ben').report(0, 'a draw'));
    expect(await room.answer(room.browser('ada').open('list-2'))).toMatchObject({ status: 'opened' });
    await room.advance(1_000);
    expect(await room.answer(room.browser('ben').report(0, 'a draw'))).toEqual({ status: 'refused', code: 'list-unavailable' });
});

it('answers an opening that is sent again with its list, and refuses it after another list replaced that one', async () => {
    const room = await openRoom(['ada', 'ben']);
    const ben = room.browser('ben');
    await room.answer(ben.report(0, 'a draw'));
    expect(await room.answer(ben.open('list-2'))).toMatchObject({ status: 'opened', list: { listId: 'list-2' } });
    expect(await room.answer(ben.open('list-2'))).toMatchObject({ status: 'opened', list: { listId: 'list-2' } });
    await room.answer(room.browser('ada').change({ action: 'report', listId: 'list-2', lastNumber: 0, value: 'a draw' }, 'report-list-2-by-ada-0000'));
    expect(await room.answer(room.browser('ada').open('list-3'))).toMatchObject({ status: 'opened' });
    await room.advance(1_000);
    expect(await room.answer(ben.open('list-2'))).toEqual({ status: 'refused', code: 'list-unavailable' });
    expect(ben.last).toMatchObject({ status: 'current', list: { listId: 'list-3' } });
});

it('does not answer an opening from a copy that no host confirms', async () => {
    const room = await openRoom(['ada', 'ben']);
    room.vanish('ada');
    await room.advance(1_000);
    const change = { action: 'open', listId: 'list-1', rulesId: 'rules@1' } as const;
    expect(await room.answer(room.browser('ben').change(change, 'open-again-by-ben-00000'))).toEqual({ status: 'unanswered' });
});

describe('a carrier that loses, doubles and reorders', () => {
    it.each([1, 2, 3, 4, 5])('keeps every browser at the same list (seed %i)', async (seed) => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        const random = createRandom(seed);
        room.carry = () => {
            const chance = random();
            const delay = () => Math.floor(random() * 900);
            return chance < 0.3 ? [] : chance < 0.5 ? [delay(), delay()] : [delay()];
        };
        for (let number = 1; number <= 12; number += 1) {
            const player = room.browser(['ada', 'ben', 'cy'][number % 3]);
            let answer = await room.answer(player.append(number, `move ${number}`));
            while (answer.status === 'unanswered' || (answer.status === 'refused' && answer.code === 'number-conflict')) {
                answer = await room.answer(player.append(number, `move ${number}`));
            }
            expect(answer).toMatchObject({ status: 'appended', move: { number } });
        }
        room.carry = () => [10];
        await room.advance(30_000);
        for (const name of ['ada', 'ben', 'cy']) {
            expect(valuesOf(room, name)).toEqual(upTo(12));
            expect(room.browser(name).last.status).toBe('current');
        }
    });

    it('takes the way over the server when the direct way swallows a frame', async () => {
        const room = await openRoom(['ada', 'ben']);
        room.carry = ({ route }) => route === 'server' ? [10] : [];
        await play(room, ['ada', 'ben'], [1, 4]);
        await room.advance(10_000);
        expect(valuesOf(room, 'ben')).toEqual(upTo(4));
    });

    it('tells the player when no host answers, and counts the change once when it is sent again', async () => {
        const room = await openRoom(['ada', 'ben']);
        room.carry = ({ from }) => from === 'ada' ? [] : [10];
        expect(await room.answer(room.browser('ben').append(1, 'move 1'))).toEqual({ status: 'unanswered' });
        room.carry = () => [10];
        expect(await room.answer(room.browser('ben').append(1, 'move 1'))).toMatchObject({ status: 'appended' });
        expect(valuesOf(room, 'ada')).toEqual(upTo(1));
    });

    it('does not call a move of the host accepted before another browser has it', async () => {
        const room = await openRoom(['ada', 'ben']);
        room.carry = ({ from }) => from === 'ada' ? [] : [10];
        expect(await room.answer(room.browser('ada').append(1, 'move 1'))).toEqual({ status: 'unanswered' });
        room.carry = () => [10];
        expect(await room.answer(room.browser('ada').append(1, 'move 1'))).toMatchObject({ status: 'appended' });
        expect(valuesOf(room, 'ben')).toEqual(upTo(1));
    });

    it('does not call it accepted either while the host loads again and asks who has it', async () => {
        const room = await openRoom(['ada', 'ben']);
        room.carry = ({ from }) => from === 'ada' ? [] : [10];
        void room.browser('ada').append(1, 'move 1');
        await room.advance(500);
        room.reload('ada');
        let isAnswered = false;
        const answer = room.browser('ada').append(1, 'move 1').finally(() => {
            isAnswered = true;
        });
        await room.advance(3_000);
        expect(isAnswered).toBe(false);
        room.carry = () => [10];
        expect(await room.answer(answer)).toMatchObject({ status: 'appended' });
        expect(valuesOf(room, 'ben')).toEqual(upTo(1));
    });

    it('does not call a report of the host accepted before another browser has it', async () => {
        const room = await openRoom(['ada', 'ben']);
        room.carry = ({ from }) => from === 'ada' ? [] : [10];
        expect(await room.answer(room.browser('ada').report(0, 'a draw'))).toEqual({ status: 'unanswered' });
        room.carry = () => [10];
        expect(await room.answer(room.browser('ada').report(0, 'a draw'))).toMatchObject({ status: 'reported' });
        expect(room.browser('ben').last).toMatchObject({ list: { result: { reports: [{ seat: 1, value: 'a draw' }] } } });
    });

    it('brings a browser that comes late a list that needs several frames', async () => {
        const room = await openRoom(['ada', 'ben']);
        for (let number = 1; number <= 60; number += 1) {
            await room.answer(room.browser(number % 2 ? 'ben' : 'ada').append(number, `${number} ${'x'.repeat(2_000)}`));
        }
        const parts = countParts(room.carried);
        room.reload('ben', new MemoryStorage());
        await room.advance(5_000);
        expect(room.browser('ben').moves).toHaveLength(60);
        expect(countParts(room.carried) - parts).toBeGreaterThan(2);
    });
});

describe('a host that goes away', () => {
    it('waits a minute for a host that lost its connection, and goes on when it returns', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 3]);
        room.disconnect('ada');
        await room.advance(1_000);
        expect(room.browser('ben').last).toMatchObject({ status: 'stale', hostReturnsByEpochMs: expect.any(Number) });
        // The direct way still carries, but a host without the server takes no change.
        expect(await room.answer(room.browser('ben').append(4, 'move 4'))).toEqual({ status: 'unanswered' });
        await room.advance(40_000);
        expect(room.hostName).toBe('ada');
        room.reconnect('ada');
        await room.advance(6_000);
        await play(room, ['ada', 'ben'], [4, 6]);
        expect(valuesOf(room, 'ben')).toEqual(upTo(6));
    });

    it('resumes after a reload with the copy of its tab', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 3]);
        const ada = room.reload('ada');
        await room.advance(6_000);
        expect(ada.last).toMatchObject({ status: 'current', list: { lastNumber: 3 } });
        await play(room, ['ada', 'ben'], [4, 5]);
        expect(valuesOf(room, 'ben')).toEqual(upTo(5));
    });

    it('resumes after a reload from the other browsers when its tab kept nothing', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 3]);
        const ada = room.reload('ada', new MemoryStorage());
        await room.advance(6_000);
        expect(ada.moves.map((move) => move.value)).toEqual(upTo(3));
        await play(room, ['ada', 'ben'], [4, 5]);
    });

    it('goes on at once under a new host when the host leaves the room', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        room.leave('ada');
        await room.advance(2_000);
        await play(room, ['ben'], [3, 4]);
        expect(valuesOf(room, 'ben')).toEqual(upTo(4));
    });

    it('goes on under a new host when the lost host only watched', async () => {
        const room = await openWatchedRoom(['ben', 'cy', 'dan']);
        await play(room, ['ben', 'cy', 'dan'], [1, 5]);
        room.vanish('ada');
        await room.advance(75_000);
        expect(room.hostName).not.toBe('ada');
        await play(room, ['ben', 'cy', 'dan'], [6, 9]);
        await room.advance(1_000);
        for (const name of ['ben', 'cy', 'dan']) {
            expect(valuesOf(room, name)).toEqual(upTo(9));
        }
    });

    it('keeps a move that only one other browser got before the watching host vanished', async () => {
        const room = await openWatchedRoom(['ben', 'cy']);
        await play(room, ['ben', 'cy'], [1, 2]);
        room.carry = ({ from, to }) => from === 'ada' && to === 'ben' ? [] : [10];
        await play(room, ['cy'], [3, 3]);
        room.vanish('ada');
        room.carry = () => [10];
        await room.advance(75_000);
        await play(room, ['ben', 'cy'], [4, 5]);
        expect(valuesOf(room, 'ben')).toEqual(upTo(5));
        expect(valuesOf(room, 'cy')).toEqual(upTo(5));
    });

    it('still knows a request that the lost host accepted', async () => {
        const room = await openWatchedRoom(['ben', 'cy']);
        const accepted = await room.answer(room.browser('ben').append(1, 'move 1', 'the-same-request-0001'));
        room.vanish('ada');
        await room.advance(75_000);
        expect(await room.answer(room.browser('ben').append(1, 'move 1', 'the-same-request-0001'))).toEqual(accepted);
        expect(valuesOf(room, 'cy')).toEqual(upTo(1));
    });
});

describe('a host that resigns', () => {
    it('gives the whole list to its successor, and the game goes on without it', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        await play(room, ['ada', 'ben', 'cy'], [1, 5]);
        expect(await room.answer(room.browser('ada').list.handOver({ principalId: null }))).toEqual({
            status: 'handed-over',
            principalId: 'ben'
        });
        expect(room.hostName).toBe('ben');
        room.leave('ada');
        await room.advance(8_000);
        await play(room, ['ben', 'cy'], [6, 9]);
        expect(valuesOf(room, 'cy')).toEqual(upTo(9));
        expect(room.browser('cy').last).toMatchObject({ status: 'current', list: { lastNumber: 9 } });
    });

    it('hands over before any list is open', async () => {
        const room = new SimulatedMoveListRoom(['ada', 'ben']);
        await room.advance(7_000);
        expect(await room.answer(room.browser('ada').list.handOver({ principalId: 'ben' }))).toEqual({
            status: 'handed-over',
            principalId: 'ben'
        });
        await room.advance(7_000);
        expect(await room.answer(room.browser('ada').open('list-1'))).toMatchObject({ status: 'opened' });
        await play(room, ['ada', 'ben'], [1, 2]);
    });

    it('stays the host when the successor does not confirm the list', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        room.carry = ({ to }) => to === 'ben' ? [] : [10];
        void room.browser('ada').append(3, 'move 3');
        expect(await room.answer(room.browser('ada').list.handOver({ principalId: 'ben' }))).toEqual({
            status: 'refused',
            code: 'successor-behind'
        });
        room.carry = () => [10];
        expect(room.hostName).toBe('ada');
        await play(room, ['ada', 'ben'], [4, 5]);
        expect(valuesOf(room, 'ben')).toEqual(upTo(5));
    });

    it('stays the host when the room refuses the appointment', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        const refuse = vi.spyOn(room, 'changeDirector').mockImplementation(() => {
            throw new Error('refused');
        });
        expect(await room.answer(room.browser('ada').list.handOver({ principalId: 'ben' }))).toEqual({
            status: 'refused',
            code: 'appointment-refused'
        });
        refuse.mockRestore();
        await room.advance(7_000);
        await play(room, ['ada', 'ben'], [3, 4]);
        expect(valuesOf(room, 'ben')).toEqual(upTo(4));
    });

    it('refuses without a successor, and in a browser that does not host', async () => {
        const room = await openRoom(['ada', 'ben'], ['cy']);
        expect(await room.answer(room.browser('ben').list.handOver({ principalId: null }))).toMatchObject({ code: 'not-host' });
        expect(await room.answer(room.browser('ada').list.handOver({ principalId: 'cy' }))).toMatchObject({ code: 'no-successor' });
    });
});

describe('two appointments', () => {
    it('lets no page take a move from a host that was replaced, until that one is back as a player', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        await play(room, ['ada', 'ben', 'cy'], [1, 2]);
        const ada = room.browser('ada');
        room.carry = ({ to }) => to === 'ada' ? [] : [10];
        ada.isDeaf = true;
        room.changeDirector({ principalId: 'ada', sessionId: 'ada' }, {
            operation: 'appoint',
            expectedDirectorEpoch: 1,
            targetPrincipalId: 'cy',
            targetSessionId: 'cy'
        });
        await room.advance(8_000);
        expect(await room.answer(ada.append(3, 'too late'))).toEqual({ status: 'unanswered' });
        expect(room.carried.some(({ from, frame }) =>
            from === 'ada' && frame.kind === 'part' && frame.epoch === 1 &&
            frame.entries.some(({ change }) => change.kind === 'move' && change.move.value === 'too late')
        )).toBe(true);
        expect(valuesOf(room, 'ben')).toEqual(upTo(2));
        expect(valuesOf(room, 'cy')).toEqual(upTo(2));
        ada.isDeaf = false;
        room.carry = () => [10];
        ada.events!.connectionReturned();
        await room.advance(8_000);
        for (const name of ['ada', 'ben', 'cy']) {
            expect(room.browser(name).last.status).toBe('current');
            expect(valuesOf(room, name)).toEqual([...upTo(2), 'too late']);
        }
    });

    it('shows a page that holds an accepted move which the host lacks that the lists differ', async () => {
        const room = await openWatchedRoom(['ben', 'cy']);
        await play(room, ['ben', 'cy'], [1, 2]);
        room.carry = ({ from, to }) => from === 'ada' && to === 'ben' ? [] : [10];
        await play(room, ['cy'], [3, 3]);
        // Ada and Cy vanish together, and Cy alone had the third move.
        room.vanish('ada');
        room.carry = ({ from, to }) => from === 'cy' || to === 'cy' ? [] : [10];
        room.disconnect('cy');
        await room.advance(75_000);
        room.carry = () => [10];
        expect(await room.answer(room.browser('ben').append(3, 'another move 3'))).toMatchObject({ status: 'appended' });
        room.reconnect('cy');
        await room.advance(8_000);
        expect(room.browser('cy').last).toMatchObject({
            status: 'diverged',
            lostMoves: [{ number: 3, value: 'move 3' }],
            list: { lastNumber: 3 }
        });
        expect(valuesOf(room, 'ben')).toEqual(['move 1', 'move 2', 'another move 3']);
    });
});

function countParts(carried: readonly CarriedFrame[]): number {
    return carried.filter(({ frame }) => frame.kind === 'part').length;
}

function createRandom(seed: number): () => number {
    let state = seed * 2_654_435_761 % 4_294_967_296;
    return () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return state / 4_294_967_296;
    };
}
