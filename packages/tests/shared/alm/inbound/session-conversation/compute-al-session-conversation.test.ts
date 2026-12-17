import { describe, expect, it } from 'vitest';

import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import {
    computeALSessionArrival,
    type ALSessionArrival
} from '@shared/alm/inbound/session-conversation/compute-al-session-conversation.ts';

const NOW_MS = 1_800_000_000_000;

/** A conversation at `lastContiguousSeq`, holding `bufferedSeqs`, its open gaps written `[from, through]`. */
function conversation(
    lastContiguousSeq: number,
    bufferedSeqs: readonly number[],
    gaps: readonly (readonly [number, number])[]
): ALSessionConversation {
    return {
        lastContiguousSeq,
        bufferedSeqs,
        updatedAtMs: NOW_MS - 1_000,
        gaps: gaps.map(([from, to]) => ({ from, to }))
    };
}

interface ArrivalCase {
    readonly name: string;
    readonly before: ALSessionConversation | undefined;
    readonly copy: ALSessionArrival;
    readonly startOwed?: boolean;
    /** Absent, every held copy is live and waits on the sequence before it. */
    readonly liveHeldWaitedSeqs?: Readonly<Record<number, number>>;
    readonly status: string;
    readonly after: ALSessionConversation;
    readonly releasableSeqs: readonly number[];
    readonly missingRanges: readonly (readonly [number, number])[];
}

function expectArrival(arrival: ArrivalCase): void {
    const step = computeALSessionArrival({
        conversation: arrival.before,
        copy: arrival.copy,
        startOwed: arrival.startOwed ?? false,
        liveHeldWaitedSeqs: arrival.liveHeldWaitedSeqs ??
            Object.fromEntries((arrival.before?.bufferedSeqs ?? []).map((seq) => [seq, seq - 1])),
        nowMs: NOW_MS
    });

    expect(step).toEqual({
        status: arrival.status,
        next: { ...arrival.after, updatedAtMs: NOW_MS },
        releasableSeqs: arrival.releasableSeqs,
        missingRanges: arrival.missingRanges.map(([from, to]) => ({ from, to }))
    });
}

describe('an arrival: every open gap loses what lies after the copy\'s prior up to the copy', () => {
    it.each<ArrivalCase>([
        {
            name: 'a gap split by an arrival keeps both parts',
            before: conversation(2, [10], [[3, 9]]),
            copy: { seq: 6, priorSeq: 4 },
            status: 'gap',
            after: conversation(2, [6, 10], [[3, 4], [7, 9]]),
            releasableSeqs: [],
            missingRanges: [[3, 4]]
        },
        {
            name: 'a gap the record says was sent to others goes, and the position passes it',
            before: conversation(2, [10], [[3, 9]]),
            copy: { seq: 9, priorSeq: 2 },
            status: 'omitted',
            after: conversation(10, [], []),
            releasableSeqs: [10],
            missingRanges: []
        },
        {
            name: 'a filled gap says nothing',
            before: conversation(2, [4], [[3, 3]]),
            copy: { seq: 3, priorSeq: 2 },
            status: 'in-order',
            after: conversation(4, [], []),
            releasableSeqs: [4],
            missingRanges: []
        },
        {
            name: 'a held copy the record says was sent to others is let go: the records contradict each other',
            before: conversation(1, [3, 4], [[2, 2]]),
            copy: { seq: 6, priorSeq: 1 },
            status: 'omitted',
            after: conversation(6, [], []),
            releasableSeqs: [],
            missingRanges: []
        },
        {
            name: 'a gap above the copy is kept',
            before: conversation(2, [5, 9], [[3, 4], [6, 8]]),
            copy: { seq: 4, priorSeq: 3 },
            status: 'gap',
            after: conversation(2, [4, 5, 9], [[3, 3], [6, 8]]),
            releasableSeqs: [],
            missingRanges: [[3, 3]]
        }
    ])('$name', expectArrival);
});

describe('an arrival: what lies between the highest known sequence below the copy and its prior opens a gap', () => {
    it.each<ArrivalCase>([
        {
            name: 'only the sequences its record says were sent here',
            before: conversation(2, [], []),
            copy: { seq: 5, priorSeq: 3 },
            status: 'gap',
            after: conversation(2, [5], [[3, 3]]),
            releasableSeqs: [],
            missingRanges: [[3, 3]]
        },
        {
            name: 'above a held copy, not below it',
            before: conversation(2, [5], [[3, 3]]),
            copy: { seq: 7, priorSeq: 6 },
            status: 'gap',
            after: conversation(2, [5, 7], [[3, 3], [6, 6]]),
            releasableSeqs: [],
            missingRanges: [[3, 3], [6, 6]]
        },
        {
            name: 'none where an open gap already covers it',
            before: conversation(2, [10], [[3, 9]]),
            copy: { seq: 5, priorSeq: 4 },
            status: 'gap',
            after: conversation(2, [5, 10], [[3, 4], [6, 9]]),
            releasableSeqs: [],
            missingRanges: [[3, 4]]
        },
        {
            name: 'up to the sequence before a copy no record speaks for',
            before: conversation(2, [], []),
            copy: { seq: 5, priorSeq: undefined },
            status: 'gap',
            after: conversation(2, [5], [[3, 4]]),
            releasableSeqs: [],
            missingRanges: [[3, 4]]
        },
        {
            name: 'up to the sequence before a copy whose prior is below the position',
            before: conversation(5, [], []),
            copy: { seq: 8, priorSeq: 3 },
            status: 'gap',
            after: conversation(5, [8], [[6, 7]]),
            releasableSeqs: [],
            missingRanges: [[6, 7]]
        },
        {
            name: 'none for a copy whose prior is the position: it is delivered past the sequences sent to others',
            before: conversation(2, [], []),
            copy: { seq: 5, priorSeq: 2 },
            status: 'omitted',
            after: conversation(5, [], []),
            releasableSeqs: [],
            missingRanges: []
        }
    ])('$name', expectArrival);
});

describe('an arrival with no record of the conversation', () => {
    it.each<ArrivalCase>([
        {
            name: 'enters at a recorded copy that owes no start',
            before: undefined,
            copy: { seq: 41, priorSeq: 40 },
            status: 'entered',
            after: conversation(41, [], []),
            releasableSeqs: [],
            missingRanges: []
        },
        {
            name: 'waits for the start a recorded copy owes, from 1 to its prior',
            before: undefined,
            copy: { seq: 5, priorSeq: 3 },
            startOwed: true,
            status: 'gap',
            after: conversation(0, [5], [[1, 3]]),
            releasableSeqs: [],
            missingRanges: [[1, 3]]
        },
        {
            name: 'delivers a first copy no record speaks for',
            before: undefined,
            copy: { seq: 1, priorSeq: undefined },
            status: 'in-order',
            after: conversation(1, [], []),
            releasableSeqs: [],
            missingRanges: []
        },
        {
            name: 'waits for everything before a later copy no record speaks for',
            before: undefined,
            copy: { seq: 4, priorSeq: undefined },
            status: 'gap',
            after: conversation(0, [4], [[1, 3]]),
            releasableSeqs: [],
            missingRanges: [[1, 3]]
        }
    ])('$name', expectArrival);
});

describe('the position: the highest known sequence below the lowest open gap', () => {
    it.each<ArrivalCase>([
        {
            name: 'moves to the copy and stops at the next gap',
            before: conversation(2, [5, 7], [[3, 4], [6, 6]]),
            copy: { seq: 3, priorSeq: 2 },
            status: 'in-order',
            after: conversation(3, [5, 7], [[4, 4], [6, 6]]),
            releasableSeqs: [],
            missingRanges: []
        },
        {
            name: 'releases the held copies it passes, lowest first',
            before: conversation(3, [5, 7], [[4, 4], [6, 6]]),
            copy: { seq: 4, priorSeq: 3 },
            status: 'in-order',
            after: conversation(5, [7], [[6, 6]]),
            releasableSeqs: [5],
            missingRanges: []
        },
        {
            name: 'stops below a held copy whose slot is gone past sequences sent to others while a live one waits on it',
            before: conversation(2, [5, 6], [[3, 3]]),
            copy: { seq: 3, priorSeq: 2 },
            liveHeldWaitedSeqs: { 6: 5 },
            status: 'in-order',
            after: conversation(3, [5, 6], []),
            releasableSeqs: [],
            missingRanges: []
        },
        {
            name: 'passes a held copy whose slot is gone from the sequence before it, releasing the live one that waits on it',
            before: conversation(2, [4, 5], [[3, 3]]),
            copy: { seq: 3, priorSeq: 2 },
            liveHeldWaitedSeqs: { 5: 4 },
            status: 'in-order',
            after: conversation(5, [], []),
            releasableSeqs: [5],
            missingRanges: []
        },
        {
            name: 'passes a held copy whose slot is gone where no delivery waits on it, as one a newer message replaced',
            before: conversation(2, [4, 5], [[3, 3]]),
            copy: { seq: 3, priorSeq: 2 },
            liveHeldWaitedSeqs: { 5: 3 },
            status: 'in-order',
            after: conversation(5, [], []),
            releasableSeqs: [5],
            missingRanges: []
        },
        {
            name: 'releases a held copy whose record named the sequence it followed',
            before: conversation(2, [5], [[3, 3]]),
            copy: { seq: 3, priorSeq: 2 },
            status: 'in-order',
            after: conversation(5, [], []),
            releasableSeqs: [5],
            missingRanges: []
        }
    ])('$name', expectArrival);
});

describe('an arrival far along its conversation', () => {
    // A page addressed rarely on a long track: the copy's prior is the page's own position, however far the copy is.
    it.each([10 ** 4, 10 ** 7, 2 ** 32 + 10, 2 ** 40])('takes copy %i, whose prior is the position', (seq) => {
        expectArrival({
            name: `copy ${seq}`,
            before: conversation(1, [], []),
            copy: { seq, priorSeq: 1 },
            status: 'omitted',
            after: conversation(seq, [], []),
            releasableSeqs: [],
            missingRanges: []
        });
    });

    it('holds a far copy whose prior lies in an open gap, the gap kept only to that prior', () => {
        expectArrival({
            name: 'far copy in a gap',
            before: conversation(1, [5], [[2, 4]]),
            copy: { seq: 2 ** 40, priorSeq: 3 },
            status: 'gap',
            after: conversation(1, [5, 2 ** 40], [[2, 3]]),
            releasableSeqs: [],
            missingRanges: [[2, 3]]
        });
    });
});

describe('the limits an arrival is refused at', () => {
    it('refuses a copy that would ask for more than the repair window', () => {
        expect(computeALSessionArrival({
            conversation: undefined,
            copy: { seq: 300, priorSeq: undefined },
            startOwed: false,
            liveHeldWaitedSeqs: {},
            nowMs: NOW_MS
        })).toEqual({ status: 'resync-required' });
    });

    it('refuses to hold a copy past the most buffered copies', () => {
        const held = Array.from({ length: 256 }, (_, index) => 3 + 2 * index);
        const gaps = held.map((seq) => [seq - 1, seq - 1] as const);

        expect(computeALSessionArrival({
            conversation: conversation(1, held, gaps),
            copy: { seq: 4, priorSeq: 3 },
            startOwed: false,
            liveHeldWaitedSeqs: Object.fromEntries(held.map((seq) => [seq, seq - 1])),
            nowMs: NOW_MS
        })).toEqual({ status: 'resync-required' });
    });
});
