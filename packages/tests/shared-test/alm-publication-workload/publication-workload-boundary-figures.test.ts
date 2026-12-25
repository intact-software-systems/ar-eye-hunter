import { describe, expect, it } from 'vitest';

import {
    decodePublicationWorkloadPublisherFigures,
    type PublicationWorkloadPublisherResults
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/decode-publication-workload-publisher-figures.ts';
import { computePublicationWorkloadBoundaryFigures } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/lateness/compute-publication-workload-boundary-figures.ts';
import {
    decodePublicationWorkloadLaneEvents,
    type PublicationWorkloadLaneEvents,
    type PublicationWorkloadOpportunity
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/lateness/decode-publication-workload-lane-events.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { toIdleALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';

import { POINT } from './publication-workload-test-point.ts';

const CADENCE_MS = 100;
const LANE_KEY = 'room.publication-workload/room.publication-workload.frame.v1';
const OUTBOUND_DIAGNOSTICS_TOPIC = 'rallar.browser.alm.outbound_diagnostics';

/** An opportunity that handed on one value of 1,500 envelope bytes and left none staged. */
function toOpportunity(atMs: number, change: Partial<PublicationWorkloadOpportunity> = {}): PublicationWorkloadOpportunity {
    return { atMs, selected: 1, deferred: 0, expired: 0, bytes: 1_500, ...change };
}

function computeFigures(stagedAtMs: readonly number[], opportunities: readonly PublicationWorkloadOpportunity[]) {
    const events: PublicationWorkloadLaneEvents = { stagedAtMs, opportunities };
    return computePublicationWorkloadBoundaryFigures(events, CADENCE_MS);
}

/** The recorder's row of one ALM outbound diagnostic of `agentId`'s page. */
function toDiagnosticRow(agentId: string, data: ApiJsonObject, topic = OUTBOUND_DIAGNOSTICS_TOPIC): ApiJsonValue {
    return {
        agentId,
        atEpochMs: 1_800_000_000_000,
        value: { kind: 'diagnostic', topic, payload: { data } }
    };
}

function toStagingRow(agentId: string, atMs: number, outcome = 'staged', laneKey = LANE_KEY): ApiJsonValue {
    return toDiagnosticRow(agentId, {
        kind: 'publication-staging',
        laneKey,
        msgId: `msg-${atMs}`,
        traceId: `trace-${atMs}`,
        atMs,
        outcome
    });
}

function toOpportunityRow(agentId: string, opportunity: PublicationWorkloadOpportunity, laneKey = LANE_KEY): ApiJsonValue {
    return toDiagnosticRow(agentId, { kind: 'publication-opportunity', laneKey, ...opportunity });
}

describe('the boundaries of a publisher\'s lane', () => {
    it('times an idle lane\'s opening against the value that opened it, and each later opening against its own value, when the lane went idle between them', () => {
        // The first opportunity is due at the first staged value, 1,000: it ran at 1,004. The lane's next boundary was
        // 1,104, and no value was staged by then, so the next value, staged at 1,500, opened the lane at once: due at
        // 1,500, it ran at 1,502.
        expect(computeFigures([1_000, 1_500], [toOpportunity(1_004), toOpportunity(1_502)]).right).toEqual({
            opportunities: 2,
            selectedFrames: 2,
            gridOpportunities: 2,
            latenessMs: {
                kind: 'recorded',
                count: 2,
                min: 2,
                max: 4,
                p50: { atLeast: 2, atMost: 2 },
                p95: { atLeast: 2, atMost: 4 },
                p99: { atLeast: 2, atMost: 4 }
            },
            accumulatedLatenessMs: 6,
            boundaryLatenessMs: [4, 2],
            shortIntervals: 0,
            envelopeBytes: { kind: 'recorded', min: 1_500, max: 1_500 },
            firstOpportunityAtMs: 1_004,
            lastOpportunityAtMs: 1_502
        });
    });

    it('times an idle lane that opened in the millisecond its value was staged, after an opportunity that ran in its own value\'s millisecond, against its own value', () => {
        // The value staged at 0 opened the lane at 0 and was selected there; the lane went idle at its boundary, 100, and
        // the value staged at 500 opened it at once. The value of 0 is no value staged after the opportunity at 0.
        expect(computeFigures([0, 500, 1_000], [toOpportunity(0), toOpportunity(500), toOpportunity(1_000)]).right)
            .toMatchObject({ boundaryLatenessMs: [0, 0, 0], accumulatedLatenessMs: 0 });
    });

    it('dues each boundary of a lane staged every 50 ms one cadence after the one before, so each boundary\'s lateness carries into the next', () => {
        // Values every 50 ms from 0. The first opportunity is due at 0 and runs at 2; the next is due at 102 and runs at
        // 105, the next at 205 and runs at 209, the last at 309 and runs at 312: 2 + 3 + 4 + 3 = 12 ms behind its grid.
        const figures = computeFigures([0, 50, 100, 150, 200, 250], [
            toOpportunity(2),
            toOpportunity(105),
            toOpportunity(209),
            toOpportunity(312)
        ]).right;

        expect(figures?.boundaryLatenessMs).toEqual([2, 3, 4, 3]);
        expect(figures?.accumulatedLatenessMs).toBe(12);
        // ceil(s / 100) over the six values is 0, 1, 1, 2, 2, 3: four boundaries of the grid.
        expect(figures?.gridOpportunities).toBe(4);
    });

    it('counts the grid\'s opportunities against a series that drifted 30 ms a boundary: six ran where the grid has seven', () => {
        // Twelve values 50 ms apart, from 0 to 550: ceil(s / 100) is 0 to 6, seven boundaries. Each opportunity after the
        // first runs 30 ms after its boundary, so the boundaries fall at 0, 130, 260, 390, 520 and 650.
        const figures = computeFigures(
            Array.from({ length: 12 }, (_, index) => index * 50),
            [0, 130, 260, 390, 520, 650].map((atMs) => toOpportunity(atMs))
        ).right;

        expect(figures).toMatchObject({
            opportunities: 6,
            gridOpportunities: 7,
            boundaryLatenessMs: [0, 30, 30, 30, 30, 30],
            accumulatedLatenessMs: 150,
            shortIntervals: 0
        });
    });

    it('dues the opportunity after one that deferred a value at its boundary, though no value was staged until after it', () => {
        // The opportunity at 0 left one value staged, so the lane was due again at 100, whatever was staged at 120.
        expect(computeFigures([0, 0, 120], [toOpportunity(0, { deferred: 1 }), toOpportunity(125)]).right?.boundaryLatenessMs)
            .toEqual([0, 25]);
    });

    it('dues the first opportunity at the first staged value, whatever was staged after it', () => {
        expect(computeFigures([5, 40], [toOpportunity(9)]).right?.boundaryLatenessMs).toEqual([4]);
    });

    it('takes a value staged in the millisecond the opportunity before ran as staged before it: the boundary still holds the next', () => {
        // A value staged at 100, the millisecond the opportunity at 100 ran, after it: the next opportunity is due at
        // its boundary, 200, as it would be for any value staged before that boundary. One staged at 300 opened the lane
        // in its own millisecond.
        expect(
            computeFigures([0, 60, 100, 300], [
                toOpportunity(0),
                toOpportunity(100),
                toOpportunity(200),
                toOpportunity(300)
            ]).right?.boundaryLatenessMs
        ).toEqual([0, 0, 0, 0]);
    });

    it('counts an opportunity less than one cadence after the one before as a short interval, and leaves its negative lateness out of the histogram', () => {
        const figures = computeFigures([0, 50], [toOpportunity(0), toOpportunity(80)]).right;

        expect(figures).toMatchObject({ shortIntervals: 1, boundaryLatenessMs: [0, -20], accumulatedLatenessMs: -20 });
        expect(figures?.latenessMs).toMatchObject({ kind: 'recorded', count: 1 });
    });

    it('reads the envelope bytes of a value from the opportunities that selected one or more, and says so where none did', () => {
        expect(
            computeFigures([0, 100, 200], [
                toOpportunity(0, { selected: 1, bytes: 1_500 }),
                toOpportunity(100, { selected: 2, bytes: 3_100 }),
                toOpportunity(200, { selected: 0, expired: 1, bytes: 0 })
            ]).right
        ).toMatchObject({ selectedFrames: 3, envelopeBytes: { kind: 'recorded', min: 1_500, max: 1_550 } });
        expect(computeFigures([0], [toOpportunity(0, { selected: 0, expired: 1, bytes: 0 })]).right?.envelopeBytes)
            .toEqual({ kind: 'no-samples' });
    });

    it('refuses a lane with no opportunity, and one with opportunities and no staged value', () => {
        expect(computeFigures([0, 50], []).left).toBe('must hold an opportunity of the publisher\'s lane: its page logged none');
        expect(computeFigures([], [toOpportunity(0)]).left)
            .toBe('must hold a staged value of the publisher\'s lane: its page logged opportunities and no staging');
    });
});

describe('the lane events of a publisher\'s page', () => {
    it('reads the agent\'s own staged values and opportunities of the lane in time order, and leaves out every other row', () => {
        const rows = [
            toStagingRow('agent-1', 50),
            toOpportunityRow('agent-1', toOpportunity(103)),
            // The page writes an opportunity once its submit settled, after a value staged meanwhile.
            toStagingRow('agent-1', 0),
            toOpportunityRow('agent-1', toOpportunity(2)),
            toStagingRow('agent-1', 60, 'superseded'),
            toStagingRow('agent-2', 10),
            toOpportunityRow('agent-2', toOpportunity(11)),
            toStagingRow('agent-1', 20, 'staged', 'room.other/room.publication-workload.frame.v1'),
            toOpportunityRow('agent-1', toOpportunity(21), 'room.other/room.publication-workload.frame.v1'),
            toDiagnosticRow(
                'agent-1',
                { kind: 'publication-staging', laneKey: LANE_KEY, atMs: 30, outcome: 'staged' },
                'rallar.browser.alm.inbound_diagnostics'
            ),
            toDiagnosticRow('agent-1', { kind: 'track-index-end', laneKey: LANE_KEY, atMs: 40 }),
            null
        ];

        expect(decodePublicationWorkloadLaneEvents({ agentId: 'agent-1', laneKey: LANE_KEY, eventRows: rows }, '$.eventRows').right)
            .toEqual({ stagedAtMs: [0, 50], opportunities: [toOpportunity(2), toOpportunity(103)] });
    });

    it('names every field it cannot read of a row of the lane\'s own events', () => {
        const rows = [
            toStagingRow('agent-1', 0),
            toDiagnosticRow('agent-1', { kind: 'publication-staging', laneKey: LANE_KEY, atMs: '5', outcome: 'staged' }),
            toDiagnosticRow('agent-1', { kind: 'publication-opportunity', laneKey: LANE_KEY, atMs: 7, selected: -1, deferred: 0, expired: 0.5 })
        ];

        expect(decodePublicationWorkloadLaneEvents({ agentId: 'agent-1', laneKey: LANE_KEY, eventRows: rows }, '$.eventRows').left)
            .toEqual([
                '$.eventRows[1].value.payload.data.atMs must be a finite number',
                '$.eventRows[2].value.payload.data.selected must be a whole number of at least 0',
                '$.eventRows[2].value.payload.data.expired must be a whole number of at least 0',
                '$.eventRows[2].value.payload.data.bytes must be a whole number of at least 0'
            ]);
    });
});

describe('the boundaries in a publisher\'s figures', () => {
    /** A publisher whose loop and stage read as any point's, and whose result carries `eventRows`. */
    function toPublisher(eventRows: readonly ApiJsonValue[] | undefined): PublicationWorkloadPublisherResults {
        return {
            agentId: 'agent-1',
            connect: undefined,
            loop: { passed: 2, childResultCount: 2, pacing: { completedIterations: 2, elapsedMs: 600, achievedRateHz: 1.6667 } },
            stats: decodeJsonValue({ rallar: { alm: { publication: toIdleALOutboundPublicationStageReport(AL_PUBLICATION_STAGE_LIMITS) } } }),
            lossRelease: undefined,
            eventRows,
            clock: { before: undefined, after: undefined }
        };
    }

    const MEASURED_POINT = { ...POINT, lateness: { kind: 'measured' } } as const;
    const ROWS = [
        toStagingRow('agent-1', 1_000),
        toOpportunityRow('agent-1', toOpportunity(1_004)),
        toStagingRow('agent-2', 1_100),
        toStagingRow('agent-1', 1_500),
        toOpportunityRow('agent-1', toOpportunity(1_502))
    ];

    it('reads a measured publisher\'s boundaries from its own rows of the family\'s lane', () => {
        const figures = decodePublicationWorkloadPublisherFigures(toPublisher(ROWS), '$.publisher', MEASURED_POINT).right;

        expect(figures?.boundaries).toMatchObject({ opportunities: 2, boundaryLatenessMs: [4, 2], firstOpportunityAtMs: 1_004 });
    });

    it('reads the lane of the granted topic on a granted point', () => {
        const grantedLane = 'room.publication-workload.granted/room.publication-workload.frame.v1';
        const rows = [toStagingRow('agent-1', 0, 'staged', grantedLane), toOpportunityRow('agent-1', toOpportunity(3), grantedLane)];
        const point = { ...MEASURED_POINT, topic: { kind: 'granted', unsubscribedHolderCount: 0, nonHolderCount: 0 } } as const;

        expect(decodePublicationWorkloadPublisherFigures(toPublisher(rows), '$.publisher', point).right?.boundaries)
            .toMatchObject({ opportunities: 1, boundaryLatenessMs: [3] });
    });

    it('states no boundaries for a point that does not measure its lateness, and refuses rows it should not have', () => {
        expect(decodePublicationWorkloadPublisherFigures(toPublisher(undefined), '$.publisher', POINT).right?.boundaries).toBeNull();
        expect(decodePublicationWorkloadPublisherFigures(toPublisher(ROWS), '$.publisher', POINT).left).toEqual([
            '$.publisher.eventRows must be absent: a point that does not measure its lateness reads no diagnostics'
        ]);
    });

    it('refuses a measured publisher with no rows, and one whose page logged no opportunity of the lane', () => {
        expect(decodePublicationWorkloadPublisherFigures(toPublisher(undefined), '$.publisher', MEASURED_POINT).left).toEqual([
            '$.publisher.eventRows must be the recorder\'s events: a point that measures its lateness reads them'
        ]);
        expect(
            decodePublicationWorkloadPublisherFigures(toPublisher([toStagingRow('agent-1', 0)]), '$.publisher', MEASURED_POINT).left
        ).toEqual(['$.publisher.eventRows must hold an opportunity of the publisher\'s lane: its page logged none']);
    });
});
