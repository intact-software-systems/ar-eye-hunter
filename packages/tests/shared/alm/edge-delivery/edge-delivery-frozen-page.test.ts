import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALEdgeCopy } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';

import { createRoomSend, EdgeRoom } from './edge-delivery-room-fixture.ts';

/** `a` reaches `d` and `e` over the relay `b` alone. */
const TREE = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a'], d: ['b'], e: ['b'] };

const EVERYBODY = ['b', 'c', 'd', 'e'];

interface FrozenPage {
    readonly who: 'the sender' | 'the relay' | 'a receiver';
    readonly forMs: number;
    /** What a browser gives the page first when it wakes. */
    readonly first: 'timers' | 'messages';
    readonly ends: readonly string[];
    readonly reaches: readonly string[];
}

/** Three messages of `a`, which are at their links when the page freezes. Each lives 30 s, and has 8 s over RTC. */
const FROZEN_PAGES: readonly FrozenPage[] = [
    { who: 'the sender', forMs: 5_000, first: 'timers', ends: ['acknowledged'], reaches: EVERYBODY },
    { who: 'the sender', forMs: 5_000, first: 'messages', ends: ['acknowledged'], reaches: EVERYBODY },
    { who: 'the sender', forMs: 20_000, first: 'timers', ends: ['acknowledged'], reaches: EVERYBODY },
    { who: 'the sender', forMs: 20_000, first: 'messages', ends: ['acknowledged'], reaches: EVERYBODY },
    // Past its own deadline a message ends for every observer by itself.
    { who: 'the sender', forMs: 60_000, first: 'timers', ends: [], reaches: EVERYBODY },
    { who: 'the relay', forMs: 5_000, first: 'timers', ends: ['acknowledged'], reaches: EVERYBODY },
    { who: 'the relay', forMs: 20_000, first: 'timers', ends: ['missing b d e'], reaches: EVERYBODY },
    { who: 'the relay', forMs: 60_000, first: 'timers', ends: ['missing b d e'], reaches: ['c'] },
    { who: 'a receiver', forMs: 5_000, first: 'timers', ends: ['acknowledged'], reaches: EVERYBODY },
    { who: 'a receiver', forMs: 20_000, first: 'timers', ends: ['missing d'], reaches: EVERYBODY },
    { who: 'a receiver', forMs: 60_000, first: 'timers', ends: ['missing d'], reaches: ['b', 'c', 'e'] }
];

const SESSION_IDS = { 'the sender': 'a', 'the relay': 'b', 'a receiver': 'd' } as const;

describe.each([
    ['this way', undefined],
    ['today\'s way', []]
])('a room send over %s while a page is frozen', (_way, sendingSessionIds) => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(FROZEN_PAGES)('ends as what is true, and reaches nobody twice, when $who freezes for $forMs ms and wakes with its $first', async (frozen) => {
        const { who, forMs, first, ends, reaches } = frozen;
        const room = new EdgeRoom({ layout: TREE, sendingSessionIds });
        room.linkDelayMs = 20;
        const messages: ALMessage[] = [];
        for (const text of ['one', 'two', 'three']) {
            messages.push(createRoomSend('a', text));
            await room.page('a').enqueue(messages.at(-1)!);
        }

        await room.freeze(SESSION_IDS[who]);
        await room.run(forMs, 100);
        const readCopiesOfSender = () => messages.map((message) => room.countArrivals(message, 'c'));
        const atWaking = readCopiesOfSender();
        await room.wake(SESSION_IDS[who], first);
        await room.run(1_000);

        // One copy of each open message at most, and not one for each wait that passed.
        expect(readCopiesOfSender().filter((count, index) => count > atWaking[index]! + 1)).toEqual([]);
        await room.run(9_000, 100);
        for (const message of messages) {
            expect(room.readEnds('a', message)).toEqual(ends);
            expect(await room.readApplicationsWith(message)).toEqual(reaches);
        }
        const next = createRoomSend('a', 'next');
        await room.page('a').enqueue(next);
        await room.run(600);
        expect(room.readEnds('a', next)).toEqual(['acknowledged']);
        expect(await room.readApplicationsWith(next)).toEqual(EVERYBODY);
    });

    it.each<[string, readonly (readonly [frozenMs: number, runsMs: number])[]]>([
        ['for 4 s each time', Array.from({ length: 5 }, () => [4_000, 1_000] as const)],
        ['for 10 s each time', [[10_000, 2_000], [10_000, 2_000]]]
    ])('hands a message over before its deadline when the sender freezes again and again, %s', async (_name, freezes) => {
        const room = new EdgeRoom({ layout: TREE, sendingSessionIds });
        room.loses = ({ toPeerId }) => toPeerId === 'd';
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message, 'hand-over');

        for (const [frozenMs, runsMs] of freezes) {
            await room.freeze('a');
            await room.run(frozenMs, 100);
            await room.wake('a', 'timers');
            await room.run(runsMs, 50);
        }

        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ kind: 'receipt-exhausted', unconfirmedPeerIds: ['d'] });
    });
});

describe('a room send this way whose sender freezes', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each([
        { startsAfterMs: 300, forMs: 10_000 },
        { startsAfterMs: 3_000, forMs: 6_000 },
        { startsAfterMs: 3_000, forMs: 10_000 }
    ])('goes again after waking, over RTC alone, when it freezes after $startsAfterMs ms for $forMs ms', async ({ startsAfterMs, forMs }) => {
        const room = new EdgeRoom({ layout: TREE });
        room.loses = ({ toPeerId }) => toPeerId === 'd';
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message, 'hold');
        await room.run(startsAfterMs, 50);
        room.loses = () => false;

        await room.freeze('a');
        await room.run(forMs, 100);
        await room.wake('a', 'timers');
        await room.run(9_000, 100);

        expect(room.readEnds('a', message)).toEqual(['acknowledged']);
        expect(await room.readApplicationsWith(message)).toEqual(EVERYBODY);
    });

    it.each(
        [
            { atEnd: 'hold', startsAfterMs: 5_000 },
            { atEnd: 'hold', startsAfterMs: 6_000 },
            { atEnd: 'hand-over', startsAfterMs: 5_000 },
            { atEnd: 'hand-over', startsAfterMs: 6_000 }
        ] as const
    )(
        'has time for one more copy and its answer ($atEnd) when the confirmations of a player were lost before it froze after $startsAfterMs ms',
        async ({ atEnd, startsAfterMs }) => {
            const room = new EdgeRoom({ layout: TREE });
            room.linkDelayMs = 35;
            const message = createRoomSend('a', 'hello');
            room.loses = ({ fromPeerId }) => fromPeerId === 'c';
            await room.page('a').enqueue(message, atEnd);
            await room.run(startsAfterMs, 50);
            await room.freeze('a');
            room.loses = () => false;
            await room.run(10_000, 100);
            await room.wake('a', 'timers');
            await room.run(9_000, 50);

            expect(room.readEnds('a', message)).toEqual(['acknowledged']);
            expect(await room.readApplicationsWith(message)).toEqual(EVERYBODY);
        }
    );

    it.each([
        { frozenMs: 4_500, runsMs: 500 },
        { frozenMs: 5_000, runsMs: 1_000 },
        { frozenMs: 3_500, runsMs: 1_500 }
    ])('reaches, over RTC alone, a player who comes back after 21 s while it freezes for $frozenMs ms and runs $runsMs ms', async ({ frozenMs, runsMs }) => {
        const room = new EdgeRoom({ layout: TREE });
        const message = createRoomSend('a', 'hello');
        const sentAtMs = Date.now();
        room.loses = ({ toPeerId }) => toPeerId === 'd' && Date.now() < sentAtMs + 21_000;
        await room.page('a').enqueue(message, 'hold');
        while (Date.now() < sentAtMs + 29_000) {
            await room.freeze('a');
            await room.run(frozenMs, 100);
            await room.wake('a', 'timers');
            await room.run(runsMs, 100);
        }

        expect(room.readEnds('a', message)).toEqual(['acknowledged']);
        expect(await room.readApplicationsWith(message)).toEqual(EVERYBODY);
    });

    it('sends nobody who has it another copy, when the page of 20 messages with a fallback carrier freezes for 5 s', async () => {
        const room = new EdgeRoom({ layout: TREE });
        room.linkDelayMs = 20;
        const messages = Array.from({ length: 20 }, (_, index) => createRoomSend('a', `message ${index}`));
        for (const message of messages) {
            await room.page('a').enqueue(message, 'hand-over');
        }
        await room.freeze('a');
        await room.run(5_000, 100);
        const carriedCount = room.carried.length;
        await room.wake('a', 'timers');
        await room.run(3_000);

        expect(room.carried.slice(carriedCount).filter(({ fromPeerId, message }) => fromPeerId === 'a' && message.id.senderId === 'a' && isALEdgeCopy(message)))
            .toEqual([]);
        for (const message of messages) {
            expect(room.readEnds('a', message)).toEqual(['acknowledged']);
        }
    });

    it('is handed over when the page freezes a second time, and nobody reaches one of the players', async () => {
        const room = new EdgeRoom({ layout: TREE });
        room.loses = ({ toPeerId }) => toPeerId === 'd';
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message, 'hand-over');
        for (let freeze = 0; freeze < 2; freeze += 1) {
            await room.run(300, 100);
            await room.freeze('a');
            await room.run(10_000, 100);
            await room.wake('a', 'timers');
        }
        await room.run(100);

        expect(room.readEnds('a', message)).toEqual(['missing d']);
    });

    it.each([
        { startsAfterMs: 7_000, forMs: 20_000 },
        { startsAfterMs: 7_900, forMs: 20_500 },
        { startsAfterMs: 300, forMs: 28_500 }
    ])(
        'still has its server turn with time left when its page freezes after $startsAfterMs ms for $forMs ms and a player cannot be reached',
        async ({ startsAfterMs, forMs }) => {
            const room = new EdgeRoom({ layout: TREE });
            room.loses = ({ toPeerId }) => toPeerId === 'd';
            const message = createRoomSend('a', 'hello');
            const sentAtMs = Date.now();
            await room.page('a').enqueue(message, 'hand-over');
            await room.run(startsAfterMs, 50);
            await room.freeze('a');
            await room.run(forMs, 50);
            await room.wake('a', 'timers');
            await room.run(3_000, 50);

            const handOver = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
            expect(handOver).toMatchObject({ unconfirmedPeerIds: ['d'] });
            expect(handOver!.atMs - sentAtMs).toBeLessThan(29_000);
        }
    );
});
