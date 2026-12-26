import { describe, expect, it } from 'vitest';

import {
    computePublicationWorkloadDeliveryFigures,
    type PublicationWorkloadDeliveryFigures
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/agreement/compute-publication-workload-delivery-figures.ts';
import {
    computePublicationWorkloadRunAgreement,
    type PublicationWorkloadComparedRun
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/agreement/compute-publication-workload-run-agreement.ts';
import { computePublicationWorkloadVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import { Either } from '@shared/resilience/Either.ts';

import { toArrivalRow } from './publication-workload-arrival-rows.ts';
import {
    EXACT_RUN,
    PUBLISHER_SESSION,
    toStatsRow,
    toVerdictInput,
    without,
    type RunEvidenceInput
} from './publication-workload-run-evidence.ts';

const RELAY = { connectionState: 'connected', candidatePairId: 'CP1', localCandidateType: 'relay', remoteCandidateType: 'srflx' };
const PATHLESS = { connectionState: 'connected' };
const DIRECT = { connectionState: 'connected', candidatePairId: 'CP2', localCandidateType: 'host', remoteCandidateType: 'host' };

/** The run as its judge leaves it, beside the rows it was judged from. */
function toJudgedRun(changes: Partial<RunEvidenceInput>) {
    const input = toVerdictInput({ ...EXACT_RUN, ...changes });
    return { verdict: computePublicationWorkloadVerdict(input), eventRows: input.evidence.eventRows };
}

function toFigures(changes: Partial<RunEvidenceInput>) {
    return computePublicationWorkloadDeliveryFigures(toJudgedRun(changes));
}

function toComparedRun(
    figures: Partial<PublicationWorkloadDeliveryFigures>,
    identity: Partial<Omit<PublicationWorkloadComparedRun, 'figures'>> = {}
): PublicationWorkloadComparedRun {
    return {
        distributedRunId: 'run-1',
        pointName: 'first-rung-rtc',
        apiBuilds: ['build-1'],
        isEveryApiBuildStated: true,
        ...identity,
        figures: Either.ofRight({
            deliveries: 8_400,
            medianMs: 200,
            percentile95Ms: 400,
            relayedPairs: 0,
            relayedBytes: 0,
            unrecordedRoutes: 0,
            ...figures
        })
    };
}

describe('the agreement of two runs of one point', () => {
    it.each([
        ['nearer than both limits', { medianMs: 210.5, percentile95Ms: 380 }, 'agree', 10.5, 20],
        ['exactly at both limits', { medianMs: 300, percentile95Ms: 550 }, 'agree', 100, 150],
        ['with only the median past its limit', { medianMs: 300.5, percentile95Ms: 400 }, 'outside', 100.5, 0],
        ['with only the 95th percentile past its limit', { medianMs: 200, percentile95Ms: 550.5 }, 'outside', 0, 150.5],
        ['far apart, one pair of one run relayed', { medianMs: 900, relayedPairs: 1 }, 'different-routes', 700, 0],
        ['alike, one pair of one run relayed', { relayedPairs: 1 }, 'different-routes', 0, 0],
        ['with relayed bytes exactly at their limit', { relayedBytes: 100_000 }, 'agree', 0, 0],
        ['with relayed bytes one above their limit', { relayedBytes: 100_001 }, 'different-routes', 0, 0]
    ])('of two runs %s', (_, change, outcome, medianDifferenceMs, percentile95DifferenceMs) => {
        const [base, changed] = [toComparedRun({}), toComparedRun(change, { distributedRunId: 'run-2' })];
        const expected = { outcome, medianDifferenceMs, percentile95DifferenceMs };
        expect(computePublicationWorkloadRunAgreement({ first: base, second: changed })).toEqual(expected);
        expect(computePublicationWorkloadRunAgreement({ first: changed, second: base })).toEqual(expected);
    });

    it('refuses two points, two builds and a run without figures, each with its reason, before it looks at the routes', () => {
        const first = toComparedRun({ relayedPairs: 1 });
        const second = {
            ...toComparedRun({}, { distributedRunId: 'run-2', pointName: 'first-rung-ws', apiBuilds: ['build-2'] }),
            figures: Either.ofLeft<readonly string[], PublicationWorkloadDeliveryFigures>(['its verdict is failed, not passed'])
        };
        expect(computePublicationWorkloadRunAgreement({ first, second })).toEqual({
            outcome: 'not-comparable',
            reasons: [
                'the runs are of two points: first-rung-rtc and first-rung-ws',
                'the API replicas of the runs state several builds: build-1, build-2',
                'the second run: its verdict is failed, not passed'
            ]
        });
    });

    it('refuses one run given twice, and two runs of the same mix of builds', () => {
        expect(computePublicationWorkloadRunAgreement({ first: toComparedRun({}), second: toComparedRun({}) })).toEqual({
            outcome: 'not-comparable',
            reasons: ['both sides are one run: run-1']
        });
        const mixed = { apiBuilds: ['build-1', 'build-2'] };
        const pair = { first: toComparedRun({}, mixed), second: toComparedRun({}, { ...mixed, distributedRunId: 'run-2' }) };
        expect(computePublicationWorkloadRunAgreement(pair)).toEqual({
            outcome: 'not-comparable',
            reasons: ['the API replicas of the runs state several builds: build-1, build-2']
        });
    });

    it('compares a run whose build is not recorded', () => {
        expect(
            computePublicationWorkloadRunAgreement({
                first: toComparedRun({}),
                second: toComparedRun({}, { distributedRunId: 'run-2', apiBuilds: [], isEveryApiBuildStated: false })
            })
                .outcome
        )
            .toBe('agree');
    });
});

describe('the figures two runs are compared by', () => {
    it('takes every subscriber\'s ages together, at places floor(n / 2) and floor(0.95 n)', () => {
        // Two subscribers got frames 1 to 60 at ages of 1 to 60 ms: places 60 and 114 of the 120 hold 31 and 58.
        expect(toFigures({ toArrivalAgeMs: (seq) => seq }).right).toEqual({
            deliveries: 120,
            medianMs: 31,
            percentile95Ms: 58,
            relayedPairs: 0,
            relayedBytes: 0,
            unrecordedRoutes: 3
        });
    });

    it('corrects each age by the mean of its agent\'s two readings, and two runs agree only then', () => {
        // The pages of the second run log every copy 200 ms earlier, and their clocks move by 400 ms over the window.
        const steady = toJudgedRun({});
        const moved = toJudgedRun({ toArrivalAgeMs: () => 20 - 200, driftMs: { 'agent-2': 400, 'agent-3': 400 } });
        const [first, second] = [steady, moved].map((run, index) => ({
            ...toComparedRun({}, { distributedRunId: `run-${index}` }),
            figures: computePublicationWorkloadDeliveryFigures(run)
        }));
        expect([first.figures.right?.medianMs, second.figures.right?.medianMs]).toEqual([20, 20]);
        expect(computePublicationWorkloadRunAgreement({ first, second }).outcome).toBe('agree');
    });

    it('counts a copy over ws like one over rtc, and a row recorded twice once', () => {
        const run = toJudgedRun({});
        const eventRows = [
            ...run.eventRows,
            ...run.eventRows,
            toArrivalRow({ agentId: 'agent-2', senderId: PUBLISHER_SESSION, seq: 61, sentAtEpochMs: 1_000, atEpochMs: 2_220, carrier: 'ws' })
        ];
        expect(computePublicationWorkloadDeliveryFigures({ ...run, eventRows }).right?.deliveries).toBe(121);
    });

    it('counts the pairs relayed at their last reading, and adds up what every agent relayed', () => {
        const { right } = toFigures({
            extraRows: {
                'agent-1': [
                    toStatsRow('agent-1', 1, [{ peerId: 'session-agent-2', ...RELAY, bytesSent: 60_000 }, {
                        peerId: 'session-agent-3',
                        ...RELAY,
                        bytesSent: 500
                    }])
                ],
                'agent-2': [toStatsRow('agent-2', 2, [{ peerId: 'session-publisher', ...RELAY, bytesSent: 0, bytesReceived: 40_001 }])],
                'agent-3': [
                    toStatsRow('agent-3', 3, [{ peerId: 'session-publisher', ...DIRECT, bytesSent: 9_000_000 }, { peerId: 'session-agent-2', ...DIRECT }])
                ]
            }
        });
        expect(right).toMatchObject({ relayedPairs: 1, relayedBytes: 100_501, unrecordedRoutes: 0 });
    });

    it('counts a pair whose path no page recorded and a peer no page named as unrecorded routes', () => {
        const { right } = toFigures({
            extraRows: {
                'agent-1': [toStatsRow('agent-1', 1, [{ peerId: 'session-agent-2', ...PATHLESS }, { peerId: 'session-nobody', ...RELAY, bytesSent: 900 }])],
                'agent-2': [toStatsRow('agent-2', 2, [])],
                'agent-3': [toStatsRow('agent-3', 3, [])]
            }
        });
        expect(right).toMatchObject({ relayedPairs: 0, relayedBytes: 900, unrecordedRoutes: 2 });
    });

    it('leaves the browser routes of a ws point out, which carry none of its frames', () => {
        const { right } = toFigures({
            parameters: { ...EXACT_RUN.parameters, carrier: 'ws' },
            extraRows: { 'agent-1': [toStatsRow('agent-1', 1, [{ peerId: 'session-agent-2', ...RELAY, bytesSent: 200_000 }])] }
        });
        expect(right).toMatchObject({ relayedPairs: 0, relayedBytes: 0, unrecordedRoutes: 0 });
    });

    it('gives no figures of a run its judge did not pass', () => {
        expect(toFigures({ arrivedSeqs: { ...EXACT_RUN.arrivedSeqs, 'agent-3': without(31) } }).left).toEqual(['its verdict is failed, not passed']);
        expect(toFigures({ state: 'running' }).left).toEqual(['its verdict is unusable, not passed']);
    });

    it('gives none where an agent that got frames lacks a clock reading, or where no frame has an age', () => {
        const run = toJudgedRun({});
        if (run.verdict.outcome !== 'passed') {
            throw new Error(`The exact run is ${run.verdict.outcome}.`);
        }
        const clocks = run.verdict.clocks.map((clock) =>
            clock.agentId === 'agent-3' && clock.readings !== null ? { ...clock, readings: { ...clock.readings, after: null } } : clock
        );
        expect(computePublicationWorkloadDeliveryFigures({ ...run, verdict: { ...run.verdict, clocks } }).left).toEqual([
            'agent-3 lacks a clock reading before or after the window, so its ages cannot be corrected'
        ]);
        expect(computePublicationWorkloadDeliveryFigures({ ...run, eventRows: [] }).left).toEqual(['its event log holds no copy of a frame']);
        const unstamped = toArrivalRow({ agentId: 'agent-2', senderId: PUBLISHER_SESSION, seq: 61, sentAtEpochMs: '{loop.atEpochMs}', atEpochMs: 2_220 });
        expect(computePublicationWorkloadDeliveryFigures({ ...run, eventRows: [...run.eventRows, unstamped] }).left).toEqual([
            'agent-2 logged a frame that states no send time'
        ]);
    });
});
