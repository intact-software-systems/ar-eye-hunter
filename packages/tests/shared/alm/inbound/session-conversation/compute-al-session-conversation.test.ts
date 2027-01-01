import { describe, expect, it } from 'vitest';

import {
    toALSessionArmedConversation,
    toALSessionGapTerms,
    type ALSessionConversation,
    type ALSessionGap,
    type ALSessionGapTerms,
    type ALSessionNotice
} from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import {
    computeALSessionArrival,
    computeALSessionDue,
    type ALSessionArrival,
    type ALSessionArrivalStep,
    type ALSessionDueStep
} from '@shared/alm/inbound/session-conversation/compute-al-session-conversation.ts';
import { toALSessionAskedGap } from '@shared/alm/inbound/session-conversation/to-al-inbound-armed-session-read.ts';

const NOW_MS = 1_800_000_000_000;

/** The terms every gap of `conversation` holds: an arrival keeps a gap's terms, whatever it cuts from it. */
const TERMS: ALSessionGapTerms = {
    message: { senderId: 'origin', msgId: 'revealing' },
    carrier: 'ws',
    dueAtMs: [NOW_MS + 1_000, NOW_MS + 3_000, NOW_MS + 7_000],
    ask: { toPeerId: 'origin', traceId: 'trace', signsForRecipient: true }
};

/** The conversation every case is of. */
const NAME = { orderingKey: 'chat', senderId: 'origin', epoch: 0 };

/** A notice written `[from, through, reason]`, as a step stores it: untold, named by the copy it names. */
type NoticeEntry = readonly [number, number, ALSessionNotice['reason']];

/**
 * A conversation at `lastContiguousSeq`, holding `bufferedSeqs`, each stored and live until far ahead, its open gaps
 * written `[from, through]` under `TERMS`, and its untold `notices`.
 */
function conversation(
    lastContiguousSeq: number,
    bufferedSeqs: readonly number[],
    gaps: readonly (readonly [number, number])[],
    notices: readonly NoticeEntry[] = []
): ALSessionConversation {
    return {
        ...NAME,
        lastContiguousSeq,
        bufferedSeqs,
        updatedAtMs: NOW_MS - 1_000,
        gaps: gaps.map(([from, to]) => ({ from, to, ...TERMS })),
        // The page keeps each held copy 30 s, less than its 60 s lifetime: one whose slot is gone was lost.
        arrived: bufferedSeqs.map((seq) => ({ seq, expiresAtMs: NOW_MS + 60_000, deliverableUntilMs: NOW_MS + 30_000, message: STORED_MESSAGE })),
        notices: notices.map(toNoticeEntry)
    };
}

const STORED_MESSAGE = { senderId: 'origin', msgId: 'stored' };

function toNoticeEntry([fromSeq, throughSeq, reason]: NoticeEntry): ALSessionNotice {
    return { fromSeq, throughSeq, reason, carrier: 'ws', message: STORED_MESSAGE, telling: null };
}

/** A record's notices as `[from, through, reason]`. */
function toNoticeEntries(record: ALSessionConversation): readonly NoticeEntry[] {
    return record.notices.map((notice) => [notice.fromSeq, notice.throughSeq, notice.reason] as const);
}

interface ArrivalCase {
    readonly name: string;
    readonly before: ALSessionConversation | undefined;
    readonly copy: Pick<ALSessionArrival, 'seq' | 'priorSeq'>;
    readonly startOwed?: boolean;
    /** Absent, every held copy is live and waits on the sequence before it. */
    readonly liveHeldWaitedSeqs?: Readonly<Record<number, number>>;
    readonly status: string;
    readonly after: ALSessionConversation;
    /** The gaps the arrival opened, which its admission times; absent, none. */
    readonly openedGaps?: readonly (readonly [number, number])[];
    readonly releasableSeqs: readonly number[];
    readonly missingRanges: readonly (readonly [number, number])[];
}

/** A copy of the case's conversation that the admission does not store, so the record's stored copies stay its own. */
function toArrival(copy: Pick<ALSessionArrival, 'seq' | 'priorSeq'>): ALSessionArrival {
    return { ...copy, expiresAtMs: NOW_MS + 60_000, carrier: 'ws', message: STORED_MESSAGE, stored: false };
}

/** The record as a case states it: its stored copies are stated by the cases that are about them. */
function withoutStored(step: ALSessionArrivalStep): ALSessionArrivalStep {
    return step.status === 'resync-required' ? step : { ...step, next: { ...step.next, arrived: [] } };
}

function expectArrival(arrival: ArrivalCase): void {
    const step = computeALSessionArrival({
        conversation: arrival.before,
        name: NAME,
        copy: toArrival(arrival.copy),
        completedThrough: 0,
        startOwed: arrival.startOwed ?? false,
        broken: null,
        liveHeldWaitedSeqs: arrival.liveHeldWaitedSeqs ??
            Object.fromEntries((arrival.before?.bufferedSeqs ?? []).map((seq) => [seq, seq - 1])),
        nowMs: NOW_MS
    });

    expect(withoutStored(step)).toEqual({
        status: arrival.status,
        next: { ...arrival.after, updatedAtMs: NOW_MS, arrived: [] },
        openedGaps: (arrival.openedGaps ?? []).map(([from, to]) => ({ from, to })),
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
            after: conversation(2, [5], []),
            openedGaps: [[3, 3]],
            releasableSeqs: [],
            missingRanges: [[3, 3]]
        },
        {
            name: 'above a held copy, not below it',
            before: conversation(2, [5], [[3, 3]]),
            copy: { seq: 7, priorSeq: 6 },
            status: 'gap',
            after: conversation(2, [5, 7], [[3, 3]]),
            openedGaps: [[6, 6]],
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
            after: conversation(2, [5], []),
            openedGaps: [[3, 4]],
            releasableSeqs: [],
            missingRanges: [[3, 4]]
        },
        {
            name: 'up to the sequence before a copy whose prior is below the position',
            before: conversation(5, [], []),
            copy: { seq: 8, priorSeq: 3 },
            status: 'gap',
            after: conversation(5, [8], []),
            openedGaps: [[6, 7]],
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
            name: 'enters at a recorded copy that owes no start, and tells the conversation starts there',
            before: undefined,
            copy: { seq: 41, priorSeq: 40 },
            status: 'entered',
            after: conversation(41, [], [], [[1, 40, 'started-here']]),
            releasableSeqs: [],
            missingRanges: []
        },
        {
            name: 'waits for the start a recorded copy owes, from 1 to its prior',
            before: undefined,
            copy: { seq: 5, priorSeq: 3 },
            startOwed: true,
            status: 'gap',
            after: conversation(0, [5], []),
            openedGaps: [[1, 3]],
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
            after: conversation(0, [4], []),
            openedGaps: [[1, 3]],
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
            name: 'passes a held copy whose slot is gone past sequences sent to others, telling it lost in its place',
            before: conversation(2, [5, 6], [[3, 3]]),
            copy: { seq: 3, priorSeq: 2 },
            liveHeldWaitedSeqs: { 6: 5 },
            status: 'in-order',
            after: conversation(6, [], [], [[5, 5, 'held-message-lost']]),
            releasableSeqs: [6],
            missingRanges: []
        },
        {
            name: 'passes a held copy whose slot is gone, telling it lost, and releases the live one that waits on it',
            before: conversation(2, [4, 5], [[3, 3]]),
            copy: { seq: 3, priorSeq: 2 },
            liveHeldWaitedSeqs: { 5: 4 },
            status: 'in-order',
            after: conversation(5, [], [], [[4, 4, 'held-message-lost']]),
            releasableSeqs: [5],
            missingRanges: []
        },
        {
            name: 'passes a held copy whose slot is gone where no delivery waits on it, telling it lost',
            before: conversation(2, [4, 5], [[3, 3]]),
            copy: { seq: 3, priorSeq: 2 },
            liveHeldWaitedSeqs: { 5: 3 },
            status: 'in-order',
            after: conversation(5, [], [], [[4, 4, 'held-message-lost']]),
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

describe('a stored copy the position passes whose slot is gone is told why the page did not deliver it', () => {
    // The slot goes when the message's lifetime ends, or earlier when the page's own retention of the copy ends. The
    // reason is what ended the slot, whatever the look's clock: a look may read after its own instant.
    it.each(
        [
            { name: 'its slot ended at its lifetime: expired', lifetimeEndsAtMs: NOW_MS, slotEndsAtMs: NOW_MS, reason: 'held-message-expired' },
            {
                name: 'its slot ended at its lifetime, after the look\'s instant: expired',
                lifetimeEndsAtMs: NOW_MS + 1,
                slotEndsAtMs: NOW_MS + 1,
                reason: 'held-message-expired'
            },
            {
                name: 'its slot ended before its lifetime: the page held it and lost it',
                lifetimeEndsAtMs: NOW_MS + 1,
                slotEndsAtMs: NOW_MS,
                reason: 'held-message-lost'
            }
        ] as const
    )('$name', ({ lifetimeEndsAtMs, slotEndsAtMs, reason }) => {
        const held = conversation(2, [4], [[3, 3]]);
        const step = computeALSessionArrival({
            conversation: { ...held, arrived: [{ seq: 4, expiresAtMs: lifetimeEndsAtMs, deliverableUntilMs: slotEndsAtMs, message: STORED_MESSAGE }] },
            name: NAME,
            copy: toArrival({ seq: 3, priorSeq: 2 }),
            completedThrough: 0,
            startOwed: false,
            broken: null,
            liveHeldWaitedSeqs: {},
            nowMs: NOW_MS
        });

        expect(step.status === 'resync-required' ? [] : toNoticeEntries(step.next)).toEqual([[4, 4, reason]]);
    });
});

describe('an arrival keeps the terms of each gap it cuts', () => {
    it('keeps both parts of a split gap under the gap\'s own terms', () => {
        const step = computeALSessionArrival({
            conversation: conversation(2, [10], [[3, 9]]),
            name: NAME,
            copy: toArrival({ seq: 6, priorSeq: 4 }),
            completedThrough: 0,
            startOwed: false,
            broken: null,
            liveHeldWaitedSeqs: { 10: 9 },
            nowMs: NOW_MS + 500
        });

        expect(step.status === 'resync-required' ? [] : step.next.gaps).toEqual([
            { from: 3, to: 4, ...TERMS },
            { from: 7, to: 9, ...TERMS }
        ]);
    });

    it('keeps both parts of a split higher gap under its own terms, not the lowest gap\'s', () => {
        const later: ALSessionGapTerms = { ...TERMS, dueAtMs: TERMS.dueAtMs.map((atMs) => atMs + 4_000) };
        const held = conversation(2, [5, 10], [[3, 4]]);
        const step = computeALSessionArrival({
            conversation: { ...held, gaps: [...held.gaps, { from: 6, to: 9, ...later }] },
            name: NAME,
            copy: toArrival({ seq: 8, priorSeq: 7 }),
            completedThrough: 0,
            startOwed: false,
            broken: null,
            liveHeldWaitedSeqs: { 5: 4, 10: 9 },
            nowMs: NOW_MS + 4_500
        });

        expect(step.status === 'resync-required' ? [] : step.next.gaps).toEqual([
            { from: 3, to: 4, ...TERMS },
            { from: 6, to: 7, ...later },
            { from: 9, to: 9, ...later }
        ]);
    });

    it('keeps two touching gaps with different terms apart', () => {
        const later: ALSessionGapTerms = { ...TERMS, dueAtMs: TERMS.dueAtMs.map((atMs) => atMs + 2_000) };
        const opened = toALSessionArmedConversation(conversation(2, [5], [[3, 4]]), [{ from: 5, to: 5 }], later);

        expect(opened.gaps).toEqual([{ from: 3, to: 4, ...TERMS }, { from: 5, to: 5, ...later }]);
    });
});

describe('the terms a gap opens under', () => {
    it.each([
        { stretch: 1, dueAtMs: [1_000, 3_000, 7_000] },
        { stretch: 1.5, dueAtMs: [1_500, 4_500, 10_500] }
    ])('asks after 1 and 3 s and gives up after 7 s, every interval stretched by $stretch', ({ stretch, dueAtMs }) => {
        expect(toALSessionGapTerms({ message: TERMS.message, carrier: 'rtc', ask: TERMS.ask, nowMs: NOW_MS, stretch }))
            .toEqual({
                message: TERMS.message,
                carrier: 'rtc',
                dueAtMs: dueAtMs.map((delayMs) => NOW_MS + delayMs),
                ask: TERMS.ask
            });
    });

    it('holds only the give-up for a gap whose copy allows no repair', () => {
        expect(toALSessionGapTerms({ message: TERMS.message, carrier: 'ws', ask: null, nowMs: NOW_MS, stretch: 1 }).dueAtMs)
            .toEqual([NOW_MS + 7_000]);
    });
});

describe('a gap without repair that a copy sent with repair asks for', () => {
    // Ruled 2026-12-19, "Yes, 6 asks for 4": the gap takes the copy's terms at the ask times still ahead, its give-up kept.
    it.each([
        { stretch: 1, arrivalMs: 500, dueAtMs: [1_000, 3_000, 7_000] },
        { stretch: 1, arrivalMs: 2_000, dueAtMs: [3_000, 7_000] },
        { stretch: 1, arrivalMs: 6_000, dueAtMs: [7_000] },
        { stretch: 1.5, arrivalMs: 2_000, dueAtMs: [4_500, 10_500] }
    ])('opened at 0, at a stretch of $stretch, with the copy arriving at $arrivalMs ms', ({ stretch, arrivalMs, dueAtMs }) => {
        const unasked = toALSessionGapTerms({ message: TERMS.message, carrier: 'ws', ask: null, nowMs: NOW_MS, stretch });
        const gap: ALSessionGap = { from: 4, to: 4, ...unasked };
        const copy = { senderId: 'origin', msgId: 'repairing' };
        const terms = toALSessionGapTerms({ message: copy, carrier: 'rtc', ask: TERMS.ask, nowMs: NOW_MS + arrivalMs, stretch });

        expect(toALSessionAskedGap(gap, terms, NOW_MS + arrivalMs)).toEqual({
            from: 4,
            to: 4,
            message: copy,
            carrier: 'rtc',
            dueAtMs: dueAtMs.map((atMs) => NOW_MS + atMs),
            ask: TERMS.ask
        });
    });
});

describe('a gap without repair asked for by a copy whose lane stretches differently', () => {
    // Each ask lands at opened + I * s_copy + G * (s_gap - s_copy), I the ask's interval sum and G the give-up's: the
    // copy's schedule moved so its give-up meets the gap's own, the times at or before the copy's arrival dropped.
    it.each([
        { gapStretch: 1, copyStretch: 1.5, arrivalMs: 500, dueAtMs: [1_000, 7_000] },
        { gapStretch: 1.5, copyStretch: 1, arrivalMs: 500, dueAtMs: [4_500, 6_500, 10_500] }
    ])(
        'opened at a stretch of $gapStretch, asked by a copy at $copyStretch arriving at $arrivalMs ms',
        ({ gapStretch, copyStretch, arrivalMs, dueAtMs }) => {
            const unasked = toALSessionGapTerms({ message: TERMS.message, carrier: 'ws', ask: null, nowMs: NOW_MS, stretch: gapStretch });
            const gap: ALSessionGap = { from: 4, to: 4, ...unasked };
            const copy = { senderId: 'origin', msgId: 'repairing' };
            const terms = toALSessionGapTerms({
                message: copy,
                carrier: 'rtc',
                ask: TERMS.ask,
                nowMs: NOW_MS + arrivalMs,
                stretch: copyStretch
            });

            expect(toALSessionAskedGap(gap, terms, NOW_MS + arrivalMs).dueAtMs).toEqual(dueAtMs.map((atMs) => NOW_MS + atMs));
        }
    );
});

interface DueCase {
    readonly name: string;
    readonly gaps: readonly ALSessionGap[];
    readonly atMs: number;
    readonly carrier?: ALSessionGap['carrier'];
    readonly maySkip?: boolean;
    /** Absent, 4 and 6 are held and live, each waiting on the sequence before it. */
    readonly held?: Readonly<{ bufferedSeqs: readonly number[]; liveHeldWaitedSeqs: Readonly<Record<number, number>>; }>;
    readonly expected: Pick<ALSessionDueStep, 'changed' | 'releasableSeqs' | 'skippedRanges' | 'nextLookAtMs'> & {
        readonly position: number;
        readonly notices: readonly NoticeEntry[];
        readonly gaps: readonly ALSessionGap[];
        readonly asks: readonly (readonly [number, number])[];
    };
}

/** The terms of a gap opened 10 s after `TERMS`'s. */
const LATER_TERMS: ALSessionGapTerms = { ...TERMS, dueAtMs: TERMS.dueAtMs.map((atMs) => atMs + 10_000) };

/** A gap `[from, to]` of `TERMS` with only its instants from `from` left. */
function gap(from: number, to: number, dueFrom = 0, terms: ALSessionGapTerms = TERMS): ALSessionGap {
    return { from, to, ...terms, dueAtMs: terms.dueAtMs.slice(dueFrom) };
}

function expectDue(due: DueCase): void {
    const before: ALSessionConversation = {
        ...conversation(2, due.held?.bufferedSeqs ?? [4, 6], []),
        updatedAtMs: NOW_MS,
        gaps: due.gaps
    };
    const step = computeALSessionDue({
        handedUnrecorded: [],
        conversation: before,
        liveHeldWaitedSeqs: due.held?.liveHeldWaitedSeqs ?? { 4: 3, 6: 5 },
        completedThrough: 2,
        carrier: due.carrier ?? 'ws',
        maySkip: due.maySkip ?? true,
        nowMs: NOW_MS + due.atMs
    });

    expect({
        changed: step.changed,
        releasableSeqs: step.releasableSeqs,
        skippedRanges: step.skippedRanges,
        nextLookAtMs: step.nextLookAtMs,
        position: step.next.lastContiguousSeq,
        notices: toNoticeEntries(step.next),
        gaps: step.next.gaps,
        asks: step.asks.map((ask) => [ask.gap.from, ask.requestNumber] as const)
    }).toEqual(due.expected);
    expect(step.next.updatedAtMs).toBe(step.changed ? NOW_MS + due.atMs : NOW_MS);
}

describe('a look at a conversation: each gap asks at its times and the lowest is given up at its last', () => {
    it.each<DueCase>([
        {
            name: 'nothing is due before the first ask',
            gaps: [gap(3, 3), gap(5, 5)],
            atMs: 999,
            expected: {
                changed: false,
                releasableSeqs: [],
                notices: [],
                skippedRanges: [],
                nextLookAtMs: NOW_MS + 1_000,
                position: 2,
                gaps: [gap(3, 3), gap(5, 5)],
                asks: []
            }
        },
        {
            name: 'a higher gap past its give-up is looked at only with the lowest, at the lowest gap\'s next ask',
            gaps: [gap(3, 3, 0, LATER_TERMS), gap(5, 5)],
            atMs: 8_000,
            expected: {
                changed: false,
                releasableSeqs: [],
                notices: [],
                skippedRanges: [],
                nextLookAtMs: NOW_MS + 11_000,
                position: 2,
                gaps: [gap(3, 3, 0, LATER_TERMS), gap(5, 5)],
                asks: []
            }
        },
        {
            name: 'each gap asks once at its time, as request 2, and spends that time',
            gaps: [gap(3, 3), gap(5, 5)],
            atMs: 1_000,
            expected: {
                changed: true,
                releasableSeqs: [],
                notices: [],
                skippedRanges: [],
                nextLookAtMs: NOW_MS + 3_000,
                position: 2,
                gaps: [gap(3, 3, 1), gap(5, 5, 1)],
                asks: [[3, 2], [5, 2]]
            }
        },
        {
            name: 'several overdue asks send one, numbered by the last that passed',
            gaps: [gap(3, 3)],
            atMs: 5_000,
            expected: {
                changed: true,
                releasableSeqs: [],
                notices: [],
                skippedRanges: [],
                nextLookAtMs: NOW_MS + 7_000,
                position: 2,
                gaps: [gap(3, 3, 2)],
                asks: [[3, 3]]
            }
        },
        {
            name: 'past its give-up the lowest gap is skipped and asks nothing; the position passes the copies above it',
            gaps: [gap(3, 3), gap(5, 5, 0, { ...TERMS, dueAtMs: TERMS.dueAtMs.map((atMs) => atMs + 500) })],
            atMs: 7_000,
            expected: {
                changed: true,
                releasableSeqs: [4],
                notices: [[3, 3, 'gave-up']],
                skippedRanges: [{ from: 3, to: 3 }],
                nextLookAtMs: NOW_MS + 7_500,
                position: 4,
                gaps: [gap(5, 5, 2, { ...TERMS, dueAtMs: TERMS.dueAtMs.map((atMs) => atMs + 500) })],
                asks: [[5, 3]]
            }
        },
        {
            name: 'every gap past its give-up is skipped, lowest first',
            gaps: [gap(3, 3, 2), gap(5, 5, 2)],
            atMs: 8_000,
            expected: {
                changed: true,
                releasableSeqs: [4, 6],
                notices: [[3, 3, 'gave-up'], [5, 5, 'gave-up']],
                skippedRanges: [{ from: 3, to: 3 }, { from: 5, to: 5 }],
                nextLookAtMs: NOW_MS + 30_000,
                position: 6,
                gaps: [],
                asks: []
            }
        },
        {
            name: 'a skip passes a held copy whose slot is gone, telling it lost after the gap, and releases the live copy past it',
            gaps: [gap(3, 3, 2)],
            atMs: 7_000,
            held: { bufferedSeqs: [4, 5, 6], liveHeldWaitedSeqs: { 4: 3, 6: 5 } },
            expected: {
                changed: true,
                releasableSeqs: [4, 6],
                notices: [[3, 3, 'gave-up'], [5, 5, 'held-message-lost']],
                skippedRanges: [{ from: 3, to: 3 }],
                nextLookAtMs: NOW_MS + 30_000,
                position: 6,
                gaps: [],
                asks: []
            }
        },
        {
            name: 'a skip passes held copies whose slots are gone after the last live one, telling each lost',
            gaps: [gap(3, 3, 2)],
            atMs: 7_000,
            held: { bufferedSeqs: [4, 5, 6], liveHeldWaitedSeqs: { 4: 3 } },
            expected: {
                changed: true,
                releasableSeqs: [4],
                notices: [[3, 3, 'gave-up'], [5, 5, 'held-message-lost'], [6, 6, 'held-message-lost']],
                skippedRanges: [{ from: 3, to: 3 }],
                nextLookAtMs: NOW_MS + 30_000,
                position: 6,
                gaps: [],
                asks: []
            }
        },
        {
            name: 'a skip passes what was sent to others up to the next open gap, and a copy waiting past the skip keeps its prior',
            gaps: [gap(3, 3, 2), gap(9, 9, 0, LATER_TERMS)],
            atMs: 7_000,
            held: { bufferedSeqs: [6, 10], liveHeldWaitedSeqs: { 6: 2, 10: 8 } },
            expected: {
                changed: true,
                releasableSeqs: [6],
                notices: [[3, 3, 'gave-up']],
                skippedRanges: [{ from: 3, to: 3 }],
                nextLookAtMs: NOW_MS + 11_000,
                position: 8,
                gaps: [gap(9, 9, 0, LATER_TERMS)],
                asks: []
            }
        },
        {
            name: 'a gap that may not be skipped yet asks nothing, spends nothing and is looked at a second later',
            gaps: [gap(3, 3), gap(5, 5)],
            atMs: 8_000,
            maySkip: false,
            expected: {
                changed: false,
                releasableSeqs: [],
                notices: [],
                skippedRanges: [],
                nextLookAtMs: NOW_MS + 9_000,
                position: 2,
                gaps: [gap(3, 3), gap(5, 5)],
                asks: []
            }
        },
        {
            name: 'a lane of another carrier asks nothing and looks at the lowest gap only at its give-up',
            gaps: [gap(3, 3), gap(5, 5)],
            atMs: 1_000,
            carrier: 'rtc',
            expected: {
                changed: false,
                releasableSeqs: [],
                notices: [],
                skippedRanges: [],
                nextLookAtMs: NOW_MS + 7_000,
                position: 2,
                gaps: [gap(3, 3), gap(5, 5)],
                asks: []
            }
        },
        {
            name: 'a lane of another carrier gives up the lowest gap at its give-up',
            gaps: [gap(3, 3)],
            atMs: 7_000,
            carrier: 'rtc',
            expected: {
                changed: true,
                releasableSeqs: [4, 6],
                notices: [[3, 3, 'gave-up']],
                skippedRanges: [{ from: 3, to: 3 }],
                nextLookAtMs: NOW_MS + 30_000,
                position: 6,
                gaps: [],
                asks: []
            }
        },
        {
            name: 'a gap whose copy allows no repair never asks, and is given up at its give-up',
            gaps: [{ from: 3, to: 3, message: TERMS.message, carrier: 'ws', dueAtMs: [NOW_MS + 7_000], ask: null }],
            atMs: 1_000,
            expected: {
                changed: false,
                releasableSeqs: [],
                notices: [],
                skippedRanges: [],
                nextLookAtMs: NOW_MS + 7_000,
                position: 2,
                gaps: [{ from: 3, to: 3, message: TERMS.message, carrier: 'ws', dueAtMs: [NOW_MS + 7_000], ask: null }],
                asks: []
            }
        }
    ])('$name', expectDue);
});

describe('a look that only forgets a delivered copy whose time is up', () => {
    it('writes the record without the copy and keeps the time of its last write, from which the record ends', () => {
        const delivered = { seq: 2, expiresAtMs: NOW_MS - 10_000, deliverableUntilMs: NOW_MS, message: STORED_MESSAGE };
        const before: ALSessionConversation = { ...conversation(2, [], []), arrived: [delivered] };

        const step = computeALSessionDue({
            handedUnrecorded: [],
            conversation: before,
            liveHeldWaitedSeqs: {},
            completedThrough: 2,
            carrier: 'ws',
            maySkip: true,
            nowMs: NOW_MS
        });

        expect({ changed: step.changed, next: step.next }).toEqual({ changed: true, next: { ...before, arrived: [] } });
    });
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
            name: NAME,
            copy: toArrival({ seq: 300, priorSeq: undefined }),
            completedThrough: 0,
            startOwed: false,
            broken: null,
            liveHeldWaitedSeqs: {},
            nowMs: NOW_MS
        })).toEqual({ status: 'resync-required' });
    });

    it('refuses to hold a copy past the most buffered copies', () => {
        const held = Array.from({ length: 256 }, (_, index) => 3 + 2 * index);
        const gaps = held.map((seq) => [seq - 1, seq - 1] as const);

        expect(computeALSessionArrival({
            conversation: conversation(1, held, gaps),
            name: NAME,
            copy: toArrival({ seq: 4, priorSeq: 3 }),
            completedThrough: 0,
            startOwed: false,
            broken: null,
            liveHeldWaitedSeqs: Object.fromEntries(held.map((seq) => [seq, seq - 1])),
            nowMs: NOW_MS
        })).toEqual({ status: 'resync-required' });
    });
});

describe('a look that gives up the gap a record opened from 1', () => {
    // The gap rule sweep's one seed 23: after a reload into a fresh store, chat-2's first copy 29 named no prior, so its
    // gap opened from 1; 46 was replaced by 47 before the gap gave up, and that notice made the start read as told.
    it.each<{ name: string; notices: readonly NoticeEntry[]; told: readonly NoticeEntry[]; }>([
        { name: 'with no notice', notices: [], told: [[1, 28, 'started-here']] },
        {
            name: 'with a held copy above it replaced',
            notices: [[46, 46, 'held-message-replaced']],
            told: [[1, 28, 'started-here'], [46, 46, 'held-message-replaced']]
        }
    ])('tells the start once, $name', ({ notices, told }) => {
        const before = conversation(0, [29, 47], [[1, 28]], notices);
        const step = computeALSessionDue({
            handedUnrecorded: [],
            conversation: before,
            liveHeldWaitedSeqs: { 29: 28, 47: 46 },
            completedThrough: 0,
            carrier: 'ws',
            maySkip: true,
            nowMs: NOW_MS + 7_000
        });

        expect(toNoticeEntries(step.next)).toEqual(told);
    });

    // A notice already holds the gap's sequences, as one a capped store's evicted record left on a slot it still keeps:
    // the skip tells nothing more, and still passes the gap.
    it('writes the passed gap a notice already tells, and tells nothing more', () => {
        const before = conversation(0, [3], [[1, 2]], [[1, 2, 'held-message-refused']]);
        const step = computeALSessionDue({
            handedUnrecorded: [],
            conversation: before,
            liveHeldWaitedSeqs: { 3: 2 },
            completedThrough: 0,
            carrier: 'ws',
            maySkip: true,
            nowMs: NOW_MS + 7_000
        });

        expect({ changed: step.changed, position: step.next.lastContiguousSeq, notices: toNoticeEntries(step.next) })
            .toEqual({ changed: true, position: 3, notices: [[1, 2, 'held-message-refused']] });
    });
});
