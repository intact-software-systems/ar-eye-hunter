import { describe, expect, it } from 'vitest';

import { EdgeReceiverStreams } from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-receiver-streams.ts';
import { EdgeRelayCache, toLiveFrames, type EdgeCachedFrame } from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-relay-cache.ts';
import { EdgeSenderStream } from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-sender-stream.ts';
import { toRangesFrom, toRangesWith, type PositionRange } from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/position-ranges.ts';

const NOBODY_KNOWN = new Map<string, string>();
const SEND = { payload: 'hello', audience: ['b', 'c'], ttlMs: 30_000 };

function createSender(maxOpenMessages = 256): EdgeSenderStream<string> {
    return new EdgeSenderStream({
        wait: { initialMs: 2_000, minMs: 2_000, maxMs: 2_000 },
        maxResends: 3,
        maxOpenMessages,
        refusedRetryMs: undefined,
        handOverAfterMs: undefined,
        lastTryAfterMs: undefined,
        asking: undefined
    });
}

function createReceiver(gapWaitMs?: number): EdgeReceiverStreams {
    return new EdgeReceiverStreams({ ackDelayMs: 250, forgetAfterMs: 60_000, gapWaitMs, asking: undefined });
}

function toStamp(position: number, lowestOpenPosition = 1) {
    return { senderId: 'a', stream: 's', position, lowestOpenPosition, isResend: false };
}

describe('position ranges', () => {
    it('join when the position between them arrives, in any order', () => {
        const ranges = [5, 1, 3, 2, 7].reduce<readonly PositionRange[]>(toRangesWith, []);

        expect(ranges).toEqual([[1, 3], [5, 5], [7, 7]]);
        expect(toRangesWith(ranges, 6)).toEqual([[1, 3], [5, 7]]);
        expect(toRangesWith(ranges, 2)).toEqual(ranges);
    });

    it('forget what lies below the lowest open position', () => {
        expect(toRangesFrom([[1, 3], [5, 7]], 6)).toEqual([[6, 7]]);
    });
});

describe('the sender ledger', () => {
    it('acknowledges a message once each recipient of its audience states it', () => {
        const sender = createSender();
        sender.openMessage(SEND, NOBODY_KNOWN, 0);

        expect(sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 0)).toEqual([]);
        expect(sender.acceptConfirmation('c', { ranges: [[1, 1]] }, 0)).toEqual([{ position: 1, state: 'acknowledged', missing: [] }]);
        expect(sender.readEarliestDueAtMs()).toBeUndefined();
    });

    it('does not take a later position as proof of an earlier one', () => {
        const sender = createSender();
        sender.openMessage(SEND, NOBODY_KNOWN, 0);
        sender.openMessage(SEND, NOBODY_KNOWN, 0);
        sender.acceptConfirmation('b', { ranges: [[2, 2]] }, 0);

        expect([...sender.takeDueWork(NOBODY_KNOWN, 2_000).resends.find(({ message }) => message.position === 1)!.recipients]).toEqual(['b', 'c']);
    });

    it('resends to the missing recipients only, and names them when the last resend goes unanswered', () => {
        const sender = createSender();
        sender.openMessage(SEND, NOBODY_KNOWN, 0);
        sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 0);

        const resentTo = [2_000, 4_000, 6_000].map((atMs) => sender.takeDueWork(NOBODY_KNOWN, atMs).resends.map(({ recipients }) => recipients));

        expect(resentTo).toEqual([[['c']], [['c']], [['c']]]);
        expect(sender.takeDueWork(NOBODY_KNOWN, 7_999)).toEqual({ resends: [], handOvers: [], ends: [] });
        expect(sender.takeDueWork(NOBODY_KNOWN, 8_000)).toEqual({ resends: [], handOvers: [], ends: [{ position: 1, state: 'failed', missing: ['c'] }] });
    });

    it('ends a message at its deadline, which a resend never moves', () => {
        const sender = createSender();
        sender.openMessage({ ...SEND, ttlMs: 3_000 }, NOBODY_KNOWN, 0);

        expect(sender.takeDueWork(NOBODY_KNOWN, 2_000).resends[0]).toMatchObject({
            message: { expiresAtMs: 3_000, nextDueAtMs: 3_000 }
        });
        expect(sender.takeDueWork(NOBODY_KNOWN, 3_000).ends).toEqual([{ position: 1, state: 'expired', missing: ['b', 'c'] }]);
    });

    it('refuses a send past its bound and takes the next one once a message ended', () => {
        const sender = createSender(1);
        sender.openMessage({ ...SEND, audience: ['b'] }, NOBODY_KNOWN, 0);

        expect(sender.openMessage(SEND, NOBODY_KNOWN, 0)).toBeUndefined();
        sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 0);
        expect(sender.openMessage(SEND, NOBODY_KNOWN, 0)?.position).toBe(2);
    });

    it('states the lowest position still open', () => {
        const sender = createSender();
        sender.openMessage({ ...SEND, audience: ['b'] }, NOBODY_KNOWN, 0);
        sender.openMessage(SEND, NOBODY_KNOWN, 0);
        sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 0);

        expect(sender.readLowestOpenPosition()).toBe(2);
    });
});

describe('the receiver ledger', () => {
    it('confirms every arrival of the delay in one statement for each sender', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(1), undefined, 0);
        receiver.acceptFrame(toStamp(3), undefined, 100);
        receiver.acceptFrame({ ...toStamp(1), senderId: 'z' }, undefined, 200);

        expect(receiver.takeDueConfirmations(249)).toEqual([]);
        expect(receiver.takeDueConfirmations(250)).toEqual([
            { senderId: 'a', stream: 's', ranges: [[1, 1], [3, 3]] },
            { senderId: 'z', stream: 's', ranges: [[1, 1]] }
        ]);
        expect(receiver.readEarliestDueAtMs()).toBeUndefined();
    });

    it('confirms a repeat again, since its sender did not hear the first confirmation', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(1), undefined, 0);
        receiver.takeDueConfirmations(250);

        expect(receiver.acceptFrame(toStamp(1), undefined, 2_000)).toBe('duplicate');
        expect(receiver.takeDueConfirmations(2_250)).toEqual([{ senderId: 'a', stream: 's', ranges: [[1, 1]] }]);
    });

    it('owes no confirmation for a copy from the server, whose own receipt tells the sender', () => {
        const receiver = createReceiver();

        expect(receiver.acceptServerCopy(toStamp(1), 0)).toBe('first');
        expect(receiver.readEarliestDueAtMs()).toBeUndefined();
        expect(receiver.acceptServerCopy(toStamp(1), 10)).toBe('duplicate');
    });

    it('takes a position below the lowest open one as a repeat, also when frames arrive out of order', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(4, 4), undefined, 0);

        expect(receiver.acceptFrame(toStamp(2, 1), undefined, 10)).toBe('duplicate');
        expect(receiver.takeDueConfirmations(250)[0]?.ranges).toEqual([[4, 4]]);
    });
});

describe('a stream that nobody has heard for its time', () => {
    it('is forgotten, and a frame of it counts as new', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(1), undefined, 0);
        receiver.takeDueConfirmations(250);
        receiver.acceptFrame({ ...toStamp(1), senderId: 'z' }, undefined, 60_000);
        receiver.takeDueConfirmations(60_250);

        expect(receiver.readStatements().map(({ senderId }) => senderId)).toEqual(['z']);
    });
});

describe('asking a neighbour for a gap', () => {
    it('asks the upstream neighbour once, after the wait for reordering', () => {
        const receiver = createReceiver(300);
        receiver.acceptFrame(toStamp(1), 'n', 0);
        receiver.acceptFrame(toStamp(3), 'n', 100);

        expect([...receiver.takeDueGapNeighbours(399)]).toEqual([]);
        expect([...receiver.takeDueGapNeighbours(400)]).toEqual(['n']);
        receiver.acceptFrame(toStamp(4), 'n', 500);
        expect([...receiver.takeDueGapNeighbours(9_000)]).toEqual([]);
    });

    it('asks nothing when the missing frame arrives within the wait', () => {
        const receiver = createReceiver(300);
        receiver.acceptFrame(toStamp(2), 'n', 0);
        receiver.acceptFrame(toStamp(1), 'n', 100);

        expect([...receiver.takeDueGapNeighbours(9_000)]).toEqual([]);
    });

    it('asks nothing for positions the sender no longer holds open', () => {
        const receiver = createReceiver(300);
        receiver.acceptFrame(toStamp(7, 7), 'n', 0);

        expect([...receiver.takeDueGapNeighbours(9_000)]).toEqual([]);
    });
});

describe('the relay cache', () => {
    const POLICY = { maxAgeMs: 10_000, maxBytes: 1_000, maxFramesPerAnswer: 64 };

    function toFrame(position: number, audience = ['b', 'c']): EdgeCachedFrame<string> {
        return { stamp: toStamp(position), payload: `m${position}`, audience, expiresAtMs: 30_000 };
    }

    function readPayloads(cache: EdgeRelayCache<string>, requester: string, ranges: readonly PositionRange[], nowMs = 0) {
        const statement = { senderId: 'a', stream: 's', ranges, lowestOpenPosition: 1 };
        return cache.readFramesFor(requester, { statements: [statement], wants: 'everything' }, nowMs).map(({ payload }) => payload);
    }

    it('lends what the requester lacks, and only to a member of the signed audience', () => {
        const cache = new EdgeRelayCache<string>(POLICY);
        [1, 2, 3].forEach((position) => cache.keep(toFrame(position), 100, 0));

        expect(readPayloads(cache, 'b', [[2, 2]])).toEqual(['m1', 'm3']);
        expect(readPayloads(cache, 'stranger', [])).toEqual([]);
    });

    it('lends a page that asks for its gaps none of the frames that may still be under way to it', () => {
        const cache = new EdgeRelayCache<string>(POLICY);
        [1, 2, 3, 4].forEach((position) => cache.keep(toFrame(position), 100, 0));
        cache.keep({ ...toFrame(1), stamp: { ...toStamp(1), senderId: 'z' }, payload: 'z1' }, 100, 0);
        const statements = [{ senderId: 'a', stream: 's', ranges: [[1, 1], [3, 3]], lowestOpenPosition: 1 }] as const;
        const readFor = (wants: 'gaps' | 'everything') => cache.readFramesFor('b', { statements, wants }, 0).map(({ payload }) => payload);

        expect(readFor('gaps')).toEqual(['m2']);
        expect(readFor('everything')).toEqual(['m2', 'm4', 'z1']);
    });

    it('keeps the first copy, whose audience a resend narrows', () => {
        const cache = new EdgeRelayCache<string>(POLICY);
        cache.keep(toFrame(1), 100, 0);
        cache.keep(toFrame(1, ['c']), 100, 0);

        expect(readPayloads(cache, 'b', [])).toEqual(['m1']);
        expect(cache.readBytes()).toBe(100);
    });

    it('forgets the oldest frames past its bytes, and every frame past its age or deadline', () => {
        const cache = new EdgeRelayCache<string>(POLICY);
        [1, 2, 3].forEach((position) => cache.keep(toFrame(position), 400, position * 1_000));

        expect(readPayloads(cache, 'b', [], 3_000)).toEqual(['m2', 'm3']);
        expect(readPayloads(cache, 'b', [], 12_000)).toEqual(['m3']);
        cache.keep({ ...toFrame(4), expiresAtMs: 12_500 }, 400, 12_000);
        expect(readPayloads(cache, 'b', [], 12_500)).toEqual(['m3']);
    });

    it.each(
        [
            { reason: 'nothing-missing', held: [toFrame(1)], ranges: [[1, 3]] },
            { reason: 'nothing-missing', held: [], ranges: [[1, 1]] },
            { reason: 'not-held', held: [toFrame(1)], ranges: [[1, 1], [3, 3]] },
            { reason: 'held-for-others', held: [toFrame(2, ['c'])], ranges: [[1, 1], [3, 3]] }
        ] as const
    )('names $reason as the reason it lends nothing', ({ reason, held, ranges }) => {
        const cache = new EdgeRelayCache<string>(POLICY);
        held.forEach((frame) => cache.keep(frame, 100, 0));
        const request = {
            statements: [{ senderId: 'a', stream: 's', ranges, lowestOpenPosition: 1 }],
            wants: 'everything'
        } as const;

        expect(cache.readFramesFor('b', request, 0)).toEqual([]);
        expect(cache.resolveMissReason(request)).toBe(reason);
    });

    it('lends a frame up to the deadline of its message and not after, as the carrier delivers it', () => {
        const frames = [{ ...toFrame(1), expiresAtMs: 30_001 }, { ...toFrame(2), expiresAtMs: 30_000 }];

        expect(toLiveFrames(frames, 30_000).map(({ payload }) => payload)).toEqual(['m1']);
    });

    it('does not take a frame that may still be under way for one held for others', () => {
        const cache = new EdgeRelayCache<string>(POLICY);
        [1, 2, 4, 5].forEach((position) => cache.keep(toFrame(position), 100, 0));
        const request = {
            statements: [{ senderId: 'a', stream: 's', ranges: [[1, 2], [4, 4]], lowestOpenPosition: 1 }],
            wants: 'gaps'
        } as const;

        expect(cache.readFramesFor('b', request, 0)).toEqual([]);
        expect(cache.resolveMissReason(request)).toBe('not-held');
    });
});
