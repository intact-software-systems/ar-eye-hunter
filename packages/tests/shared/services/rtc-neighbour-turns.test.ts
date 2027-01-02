import { RtcNeighbourTurns } from '@shared/services/rtc-neighbour-turns.ts';
import { afterEach, describe, expect, it } from 'vitest';

const turnsMade: RtcNeighbourTurns[] = [];

function createTurns(input: RtcNeighbourTurns.Input): RtcNeighbourTurns {
    const turns = new RtcNeighbourTurns(input);
    turnsMade.push(turns);
    return turns;
}

/** Judges `copies` as `peer:origin`, offered at once, and answers them in the order of their turns. */
async function readTurnOrder(turns: RtcNeighbourTurns, copies: readonly string[]): Promise<readonly string[]> {
    const order: string[] = [];
    await Promise.all(copies.map(async (copy, index) => {
        const [fromPeerId, originPeerId] = copy.split(':') as [string, string];
        if (await turns.begin({ fromPeerId, originPeerId, isOrdered: false, computeByteLength: () => 1, readRepeat: () => undefined })) {
            order.push(`${copy}#${index}`);
            void turns.end();
        }
    }));
    return order;
}

describe('RtcNeighbourTurns', () => {
    afterEach(() => turnsMade.splice(0).forEach((turns) => turns.dispose()));

    it('begins a turn at once while one is free', () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 4, waitingBytes: 1_000 });

        expect(turns.begin({ fromPeerId: 'a', originPeerId: 'a', isOrdered: false, computeByteLength: () => 1, readRepeat: () => undefined })).toBe(true);
    });

    it('gives neighbours their turns one after the other', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 10, waitingBytes: 1_000 });

        expect(await readTurnOrder(turns, ['a:a', 'a:a', 'a:a', 'a:a', 'b:b']))
            .toEqual(['a:a#0', 'a:a#1', 'b:b#4', 'a:a#2', 'a:a#3']);
    });

    it('gives the origins behind one neighbour their turns one after the other', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 10, waitingBytes: 1_000 });

        expect(await readTurnOrder(turns, ['a:a', 'a:a', 'a:a', 'a:a', 'a:c']))
            .toEqual(['a:a#0', 'a:a#1', 'a:c#4', 'a:a#2', 'a:a#3']);
    });

    it('gives up the oldest copy of the origin that has the most waiting, past the neighbour\'s places', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 3, waitingBytes: 1_000 });

        expect(await readTurnOrder(turns, ['a:a', 'a:a', 'a:a', 'a:a', 'a:c', 'b:b']))
            .toEqual(['a:a#0', 'a:a#2', 'b:b#5', 'a:c#4', 'a:a#3']);
    });

    it('gives up copies past the neighbour\'s bytes', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 10, waitingBytes: 100 });
        const begin = (originPeerId: string, bytes: number) =>
            turns.begin({ fromPeerId: 'a', originPeerId, isOrdered: false, computeByteLength: () => bytes, readRepeat: () => undefined });
        begin('a', 60);
        const [first, small, second] = [begin('a', 60), begin('c', 10), begin('a', 60)];

        expect(await first).toBe(false);
        void turns.end();
        expect(await second).toBe(true);
        void turns.end();
        expect(await small).toBe(true);
    });

    it('keeps giving turns after an origin lost its only copy', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 3, waitingBytes: 1_000 });

        const order = await readTurnOrder(turns, ['a:a', 'a:b', 'a:c', 'a:d', 'a:e', 'a:f', 'z:z']);

        expect(order).toHaveLength(5);
        expect(order).toContain('z:z#6');
    });

    it('gives up the newest copy of an origin whose copies are all ordered, which leaves no gap between those it keeps', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 2, waitingBytes: 1_000 });
        const begin = (isOrdered: boolean) =>
            turns.begin({ fromPeerId: 'a', originPeerId: 'a', isOrdered, computeByteLength: () => 1, readRepeat: () => undefined });
        begin(true);
        const waiting = [begin(true), begin(true), begin(true)];

        expect(await waiting[2]).toBe(false);
        void turns.end();
        expect(await waiting[0]).toBe(true);
        void turns.end();
        expect(await waiting[1]).toBe(true);
    });

    it('takes a copy at once again after the last turn ended', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 3, waitingBytes: 1_000 });
        await readTurnOrder(turns, ['a:a', 'a:a']);
        await new Promise((resolve) => setTimeout(resolve, 5));

        expect(turns.begin({ fromPeerId: 'a', originPeerId: 'a', isOrdered: false, computeByteLength: () => 1, readRepeat: () => undefined })).toBe(true);
    });

    it('holds as many turns at one time as it is told, and gives one that ended to the copy that waits', async () => {
        const turns = createTurns({ judgedAtOnce: 2, waiting: 3, waitingBytes: 1_000 });
        const begin = () => turns.begin({ fromPeerId: 'a', originPeerId: 'a', isOrdered: false, computeByteLength: () => 1, readRepeat: () => undefined });
        expect([begin(), begin()]).toEqual([true, true]);
        const waiting = begin();
        expect(waiting).toBeInstanceOf(Promise);

        await turns.end();

        expect(await waiting).toBe(true);
        expect(begin()).toBeInstanceOf(Promise);
    });

    it('gives up an unordered copy before the ordered ones of its origin', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 2, waitingBytes: 1_000 });
        const begin = (isOrdered: boolean) =>
            turns.begin({ fromPeerId: 'a', originPeerId: 'a', isOrdered, computeByteLength: () => 1, readRepeat: () => undefined });
        begin(true);
        const [ordered, unordered, last] = [begin(true), begin(false), begin(true)];

        expect(await unordered).toBe(false);
        await turns.end();
        expect(await ordered).toBe(true);
        await turns.end();
        expect(await last).toBe(true);
    });

    describe('with several copies of one message', () => {
        const toCopy = (key: string, recipients: readonly string[], fromPeerId = 'a') => ({
            fromPeerId,
            originPeerId: 'a',
            isOrdered: false,
            computeByteLength: () => 1,
            readRepeat: () => ({ key, recipients })
        });

        it('takes no place for one while an earlier one that goes to the same players still waits behind the same neighbour', () => {
            const turns = createTurns({ judgedAtOnce: 1, waiting: 10, waitingBytes: 1_000 });
            turns.begin(toCopy('m1', ['b', 'c']));

            expect(turns.begin(toCopy('m1', ['b', 'c']))).toBeInstanceOf(Promise);
            expect(turns.begin(toCopy('m1', ['b']))).toBe(false);
            expect(turns.begin(toCopy('m1', ['b', 'd']))).toBeInstanceOf(Promise);
            expect(turns.begin(toCopy('m2', ['b']))).toBeInstanceOf(Promise);
            expect(turns.begin(toCopy('m1', ['b'], 'another neighbour'))).toBeInstanceOf(Promise);
        });

        it('takes a place again once the earlier one had its turn', async () => {
            const turns = createTurns({ judgedAtOnce: 1, waiting: 10, waitingBytes: 1_000 });
            turns.begin(toCopy('m0', ['b']));
            const earlier = turns.begin(toCopy('m1', ['b']));
            void turns.end();
            expect(await earlier).toBe(true);

            expect(turns.begin(toCopy('m1', ['b']))).toBeInstanceOf(Promise);
        });
    });

    it('gives up what waits when it is disposed', async () => {
        const turns = createTurns({ judgedAtOnce: 1, waiting: 3, waitingBytes: 1_000 });
        turns.begin({ fromPeerId: 'a', originPeerId: 'a', isOrdered: false, computeByteLength: () => 1, readRepeat: () => undefined });
        const waiting = turns.begin({ fromPeerId: 'a', originPeerId: 'a', isOrdered: false, computeByteLength: () => 1, readRepeat: () => undefined });

        turns.dispose();

        expect(await waiting).toBe(false);
    });
});
