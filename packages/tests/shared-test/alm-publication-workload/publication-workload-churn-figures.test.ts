import { describe, expect, it } from 'vitest';

import {
    computePublicationWorkloadChurnerSplit,
    computePublicationWorkloadDuplicateArrivals,
    type PublicationWorkloadArrival,
    type PublicationWorkloadChurnCycleTimes,
    type PublicationWorkloadSend
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-churn-figures.ts';
import { AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';

/** Frames 1 to `count` of `senderId`, frame k sent at k seconds and `offsetMs` more. */
function toSends(senderId: string, count: number, offsetMs = 0): readonly PublicationWorkloadSend[] {
    return Array.from({ length: count }, (_, index) => ({
        senderId,
        seq: index + 1,
        sentAtEpochMs: (index + 1) * 1_000 + offsetMs
    }));
}

/** A copy of a frame the page logged at `atEpochMs`. */
function toArrival(send: PublicationWorkloadSend, atEpochMs: number): PublicationWorkloadArrival {
    return { senderId: send.senderId, seq: send.seq, atEpochMs };
}

const PUBLISHER = 'session-publisher';
const SENDS = toSends(PUBLISHER, 12);

function toSent(seq: number): PublicationWorkloadSend {
    return SENDS[seq - 1];
}

/**
 * Two cycles: the first leaves at 3,500, has left by 3,700, rejoins at 5,200 and is ready at 6,500; the second leaves
 * at 8,500, has left by 8,600, rejoins at 9,500 and is ready at 10,800. It is owed frames 1 to 3, 7 and 8, and 11 and
 * 12: seven.
 */
const TWO_CYCLES: readonly PublicationWorkloadChurnCycleTimes[] = [
    { leftAtEpochMs: 3_500, leftEndedAtEpochMs: 3_700, rejoinStartedAtEpochMs: 5_200, readyAtEpochMs: 6_500 },
    { leftAtEpochMs: 8_500, leftEndedAtEpochMs: 8_600, rejoinStartedAtEpochMs: 9_500, readyAtEpochMs: 10_800 }
];

const ARRIVALS: readonly PublicationWorkloadArrival[] = [
    toArrival(toSent(1), 1_020),
    toArrival(toSent(2), 2_015),
    // The same frame again.
    toArrival(toSent(2), 2_030),
    // Sent at 3,000, just before the leave at 3,500, and logged during the leave.
    toArrival(toSent(3), 3_600),
    // Sent and logged while the page was away.
    toArrival(toSent(4), 4_010),
    // Sent after the rejoin started and logged before the layout accepted the page.
    toArrival(toSent(6), 6_010),
    toArrival(toSent(7), 7_020),
    toArrival(toSent(8), 8_020),
    toArrival(toSent(11), 11_030)
];

describe('computePublicationWorkloadChurnerSplit', () => {
    it('owes a churner the frames sent before its first leave and after each ready point, and reports what each cycle cost', () => {
        const split = computePublicationWorkloadChurnerSplit({
            sends: SENDS,
            arrivals: ARRIVALS,
            cycles: TWO_CYCLES,
            lostSequenceNumbers: []
        });

        // Owed and delivered: 1, 2, 3, 7, 8 and 11; frame 12 never arrived. Logged while away, in [3,700, 5,200): frame
        // 4; frame 6, logged after the rejoin started, is delivered before the ready point instead.
        expect({ ...split, owedAgeMs: undefined }).toEqual({
            owedFrames: 7,
            owedDelivered: 6,
            deliveredWhileAbsent: 1,
            cycles: [
                {
                    leftAtEpochMs: 3_500,
                    rejoinStartedAtEpochMs: 5_200,
                    readyAtEpochMs: 6_500,
                    rejoinToReadyMs: 1_300,
                    // Frame 6, sent at 6,000 and logged at 6,010.
                    rejoinToFirstFrameMs: 810,
                    // Frame 6 is the one frame sent in [5,200, 6,500).
                    deliveredBeforeReady: 1,
                    missedBeforeReady: 0,
                    // Frames 7 and 8, sent between the ready point and the next leave at 8,500.
                    owedAfterReady: 2
                },
                {
                    leftAtEpochMs: 8_500,
                    rejoinStartedAtEpochMs: 9_500,
                    readyAtEpochMs: 10_800,
                    rejoinToReadyMs: 1_300,
                    // Frame 11, logged at 11,030.
                    rejoinToFirstFrameMs: 1_530,
                    // Frame 10, sent in [9,500, 10,800), never arrived.
                    deliveredBeforeReady: 0,
                    missedBeforeReady: 1,
                    // Frames 11 and 12, sent after the last ready point.
                    owedAfterReady: 2
                }
            ],
            owedAgeMs: undefined
        });
    });

    it('records the age of each owed frame\'s first copy on the family\'s bounds, a frame logged twice once', () => {
        const { owedAgeMs } = computePublicationWorkloadChurnerSplit({
            sends: SENDS,
            arrivals: ARRIVALS,
            cycles: TWO_CYCLES,
            lostSequenceNumbers: []
        });

        // Frames 1, 2, 3, 7, 8 and 11 at 20, 15, 600, 20, 20 and 30 ms: four up to 20 ms, one up to 50, one up to 1,000.
        expect(owedAgeMs).toEqual({
            histogram: {
                upperBounds: AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
                bucketCounts: [0, 0, 0, 0, 4, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
                count: 6,
                sum: 705,
                min: 15,
                max: 600
            },
            unrecordedSamples: 0
        });
    });

    it('owes a churner no frame a ws loss drops, and counts none of them missed before a ready point', () => {
        const split = computePublicationWorkloadChurnerSplit({
            sends: SENDS,
            arrivals: ARRIVALS,
            cycles: TWO_CYCLES,
            lostSequenceNumbers: [2, 10]
        });

        // Owed: 1, 3, 7, 8, 11 and 12; frame 2 is the seed's though a copy of it is on the log.
        expect(split).toMatchObject({ owedFrames: 6, owedDelivered: 5 });
        expect(split.cycles.map((cycle) => cycle.missedBeforeReady)).toEqual([0, 0]);
        // Frames 7 and 8, then 11 and 12: the seed drops neither pair.
        expect(split.cycles.map((cycle) => cycle.owedAfterReady)).toEqual([2, 2]);
    });

    it('says a cycle after which no frame arrived has no first frame, and owes nothing after a ready point the window ended before', () => {
        const sends = toSends(PUBLISHER, 6);
        const split = computePublicationWorkloadChurnerSplit({
            sends,
            arrivals: sends.slice(0, 4).map((send) => toArrival(send, send.sentAtEpochMs + 10)),
            cycles: [
                { leftAtEpochMs: 4_500, leftEndedAtEpochMs: 4_600, rejoinStartedAtEpochMs: 5_500, readyAtEpochMs: 6_200 }
            ],
            lostSequenceNumbers: []
        });

        // Frames 1 to 4 were sent before the leave; frame 5 while away; frame 6 before the ready point, never logged.
        expect({ ...split, owedAgeMs: undefined }).toEqual({
            owedFrames: 4,
            owedDelivered: 4,
            deliveredWhileAbsent: 0,
            cycles: [{
                leftAtEpochMs: 4_500,
                rejoinStartedAtEpochMs: 5_500,
                readyAtEpochMs: 6_200,
                rejoinToReadyMs: 700,
                rejoinToFirstFrameMs: null,
                deliveredBeforeReady: 0,
                missedBeforeReady: 1,
                // No frame was sent after the ready point: the cycle measured nothing after its rejoin.
                owedAfterReady: 0
            }],
            owedAgeMs: undefined
        });
    });

    it('tells two publishers\' frames apart by sender, so the same sequence number from each is two frames', () => {
        const first = toSends('session-a', 4);
        const second = toSends('session-b', 4, 300);
        const split = computePublicationWorkloadChurnerSplit({
            sends: [...first, ...second],
            arrivals: [
                toArrival(first[0], 1_010),
                toArrival(second[0], 1_310),
                toArrival(first[1], 2_010),
                // The second publisher's frame 2, sent at 2,300, never arrived.
                toArrival(first[2], 3_100),
                toArrival(second[2], 3_310),
                toArrival(first[3], 4_010),
                toArrival(second[3], 4_310)
            ],
            cycles: [
                { leftAtEpochMs: 2_500, leftEndedAtEpochMs: 2_600, rejoinStartedAtEpochMs: 3_000, readyAtEpochMs: 3_200 }
            ],
            lostSequenceNumbers: []
        });

        // Owed: both frames 1 and 2 before 2,500, and from 3,200 the second's frame 3 and both frames 4. The first's frame
        // 3, sent at 3,000, came before the ready point and arrived then, once the rejoin had started.
        expect(split).toMatchObject({ owedFrames: 7, owedDelivered: 6, deliveredWhileAbsent: 0 });
        // After the ready point at 3,200: the second's frame 3 and both frames 4.
        expect(split.cycles[0])
            .toMatchObject({ deliveredBeforeReady: 1, missedBeforeReady: 0, rejoinToFirstFrameMs: 100, owedAfterReady: 3 });
    });
});

describe('a churner\'s copies between its leave and its ready point', () => {
    it('counts a copy logged once the rejoin started as delivered before the ready point, not while away', () => {
        const send = { senderId: PUBLISHER, seq: 1, sentAtEpochMs: 9_600 };
        const split = computePublicationWorkloadChurnerSplit({
            sends: [send],
            arrivals: [toArrival(send, 9_620)],
            cycles: [{ leftAtEpochMs: 6_000, leftEndedAtEpochMs: 6_100, rejoinStartedAtEpochMs: 9_100, readyAtEpochMs: 10_800 }],
            lostSequenceNumbers: []
        });

        expect(split.deliveredWhileAbsent).toBe(0);
        expect(split.cycles[0]).toMatchObject({ deliveredBeforeReady: 1, missedBeforeReady: 0, rejoinToFirstFrameMs: 520 });
    });
});

describe('computePublicationWorkloadDuplicateArrivals', () => {
    it('counts every copy of a frame beyond its first, by sender and sequence number', () => {
        const first = toSends('session-a', 3);
        const second = toSends('session-b', 3);

        expect(computePublicationWorkloadDuplicateArrivals(ARRIVALS)).toBe(1);
        expect(computePublicationWorkloadDuplicateArrivals([...first, ...second].map((send) => toArrival(send, 0)))).toBe(0);
        expect(computePublicationWorkloadDuplicateArrivals([first[0], first[0], first[0]].map((send) => toArrival(send, 0))))
            .toBe(2);
        expect(computePublicationWorkloadDuplicateArrivals([])).toBe(0);
    });
});
