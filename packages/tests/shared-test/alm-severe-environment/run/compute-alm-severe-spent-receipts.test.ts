import { expect, it } from 'vitest';

import type { AlmSevereLinkEstimateReading } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import { computeAlmSevereSpentReceipts } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/compute-alm-severe-spent-receipts.ts';
import {
    ALM_SEVERE_PLAYER_ROLES,
    type AlmSeverePlayerRole
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';

import { toAlmSevereRunRecord } from '../measures/alm-severe-run-record-fixture.ts';
import { toLinkEstimateFigures } from './alm-severe-link-estimate-fixture.ts';

type Phase = AlmSevereLinkEstimateReading['phase'];

/** Two commands of the publisher; the second misses one receiver. */
const RECORD = toAlmSevereRunRecord({
    phaseEnds: [2000, 4000, 6000, 40_000],
    networkReturned: 4000,
    streams: [{
        sender: 'publisher',
        kind: 'command',
        firstDue: 0,
        intervalMs: 1000,
        ends: 2000,
        sends: [
            { at: 0, deadline: 30_000, arrivals: { 'joining-publisher': 40, subscriber: 40 } },
            { at: 1000, deadline: 31_000, arrivals: { subscriber: 40 } }
        ]
    }],
    players: ALM_SEVERE_PLAYER_ROLES.map((playerId) => ({ playerId }))
});

/** The publisher's rtc counts at the end of each phase; the other pages count none. */
function toReadings(rtcOfPublisher: Readonly<Record<Phase, number | 'not-connected'>>): readonly AlmSevereLinkEstimateReading[] {
    return (['settled', 'bad', 'recovery'] as const).flatMap((phase) =>
        ALM_SEVERE_PLAYER_ROLES.map((playerId) => toReading(phase, playerId, playerId === 'publisher' ? rtcOfPublisher[phase] : 0))
    );
}

function toReading(phase: Phase, playerId: AlmSeverePlayerRole, count: number | 'not-connected'): AlmSevereLinkEstimateReading {
    if (count === 'not-connected') {
        return { phase, playerId, atEpochMs: 0, answer: { kind: 'not-connected' } };
    }
    const figures = toLinkEstimateFigures();
    const rtc = { ...figures.rtc, loss: { ...figures.rtc.loss, receiptExhaustedMessages: count } };
    return { phase, playerId, atEpochMs: 0, answer: { kind: 'read', figures: { ...figures, rtc } } };
}

it('gives each phase what the pages counted in it, and the least that reached every receiver', () => {
    expect(computeAlmSevereSpentReceipts(toReadings({ settled: 1, bad: 4, recovery: 5 }), RECORD)).toEqual({
        phases: [
            { phase: 'settled', rtc: 1, ws: 0 },
            { phase: 'bad', rtc: 3, ws: 0 },
            { phase: 'recovery', rtc: 1, ws: 0 }
        ],
        reachedEveryReceiverAtLeast: 4
    });
});

it('takes a count below the last one as that of a new connect', () => {
    const { phases } = computeAlmSevereSpentReceipts(toReadings({ settled: 0, bad: 4, recovery: 2 }), RECORD);

    expect(phases.map(({ rtc }) => rtc)).toEqual([0, 4, 2]);
});

it('leaves a phase a page gave no count for unmeasured, and the whole with it', () => {
    const spent = computeAlmSevereSpentReceipts(toReadings({ settled: 0, bad: 'not-connected', recovery: 2 }), RECORD);

    expect(spent.phases.map(({ rtc }) => rtc)).toEqual([0, 'not-measured', 2]);
    expect(spent.reachedEveryReceiverAtLeast).toBe('not-measured');
});

it('says none when fewer waits ran out than commands went missing somewhere', () => {
    expect(computeAlmSevereSpentReceipts(toReadings({ settled: 0, bad: 0, recovery: 0 }), RECORD).reachedEveryReceiverAtLeast)
        .toBe(0);
});
