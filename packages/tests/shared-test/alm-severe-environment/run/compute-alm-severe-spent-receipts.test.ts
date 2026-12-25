import { expect, it } from 'vitest';

import type { AlmSevereLinkEstimateReading } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import { computeAlmSevereSpentReceipts } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/compute-alm-severe-spent-receipts.ts';
import {
    ALM_SEVERE_PLAYER_ROLES,
    type AlmSeverePlayerRole
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';

import { at, toAlmSevereRunRecord, type TestStream } from '../measures/alm-severe-run-record-fixture.ts';
import { toLinkEstimateFigures } from './alm-severe-link-estimate-fixture.ts';

type Counts = number | 'not-connected' | 'failed';
type Expected = number | 'not-measured';

/** Two commands of the publisher reached a receiver less than all, by `missing`; a third never became a message. */
function toRecord(missing: number, connectedFrom: readonly number[] = [0]) {
    return toAlmSevereRunRecord({
        phaseEnds: [2000, 4000, 6000, 40_000],
        networkReturned: 4000,
        streams: [{
            sender: 'publisher',
            kind: 'command',
            firstDue: 0,
            intervalMs: 500,
            ends: 2000,
            sends: [0, 500, 1000].map((sentAt, index): TestStream['sends'][number] =>
                index === 2 ? { at: sentAt, refused: true } : {
                    at: sentAt,
                    deadline: 30_000 + sentAt,
                    arrivals: index < missing ? { subscriber: 40 } : { 'joining-publisher': 40, subscriber: 40 }
                }
            )
        }],
        players: ALM_SEVERE_PLAYER_ROLES.map((playerId) => ({
            playerId,
            connected: playerId === 'publisher'
                ? connectedFrom.map((from, index) => [from, connectedFrom[index + 1] ?? 40_000] as const)
                : [[0, 40_000]]
        }))
    });
}

/** One page's counts at the end of each phase; the other pages count none. */
function toReadings(
    rtc: readonly Counts[],
    ws: readonly Counts[] = [0, 0, 0],
    counting: AlmSeverePlayerRole = 'publisher'
): readonly AlmSevereLinkEstimateReading[] {
    return (['settled', 'bad', 'recovery'] as const).flatMap((phase, index) =>
        ALM_SEVERE_PLAYER_ROLES.map((playerId): AlmSevereLinkEstimateReading => ({
            phase,
            playerId,
            atEpochMs: at(2000 * (index + 1) + 10),
            answer: playerId === counting ? toAnswer(rtc[index], ws[index]) : toAnswer(0, 0)
        }))
    );
}

function toAnswer(rtcCount: Counts, wsCount: Counts): AlmSevereLinkEstimateReading['answer'] {
    if (rtcCount === 'failed' || wsCount === 'failed') {
        return { kind: 'failed', reason: 'no answer' };
    }
    if (rtcCount === 'not-connected' || wsCount === 'not-connected') {
        return { kind: 'not-connected' };
    }
    const { rtc, ws, ...figures } = toLinkEstimateFigures();
    return {
        kind: 'read',
        figures: {
            ...figures,
            rtc: { ...rtc, loss: { ...rtc.loss, receiptExhaustedMessages: rtcCount } },
            ws: { ...ws, loss: { ...ws.loss, receiptExhaustedMessages: wsCount } }
        }
    };
}

it('gives each phase what the pages counted in it, and the least that reached every receiver', () => {
    expect(computeAlmSevereSpentReceipts(toReadings([1, 4, 5]), toRecord(1))).toEqual({
        phases: [
            { phase: 'settled', rtc: 1, ws: 0 },
            { phase: 'bad', rtc: 3, ws: 0 },
            { phase: 'recovery', rtc: 1, ws: 0 }
        ],
        reachedEveryReceiverAtLeast: 4
    });
});

it('counts a message that ran out on rtc and then on ws once', () => {
    const spent = computeAlmSevereSpentReceipts(toReadings([0, 2, 2], [0, 1, 2]), toRecord(2));

    expect(spent.phases.map(({ rtc, ws }) => [rtc, ws])).toEqual([[0, 0], [2, 1], [0, 1]]);
    expect(spent.reachedEveryReceiverAtLeast).toBe(0);
});

it.each<readonly [string, readonly Counts[], readonly number[], readonly Expected[]]>([
    ['a new connect within a phase hides what was before', [0, 4, 2], [0, 4500], [0, 4, 'not-measured']],
    ['a count of 0 after a new connect is no count of the phase', [0, 0, 0], [0, 2500], [0, 'not-measured', 0]],
    ['a lower count without a known connect is not explained', [0, 4, 2], [0], [0, 4, 'not-measured']],
    ['a page without a connection counts from 0 at its next', [0, 'not-connected', 2], [0, 4500], [0, 'not-measured', 2]],
    ['a failed read leaves the phase after it open too', [0, 'failed', 2], [0], [0, 'not-measured', 'not-measured']],
    ['a second connect after that hides the first', [0, 'not-connected', 2], [0, 4300, 5000], [0, 'not-measured', 'not-measured']]
])('takes the pages\' counts for no more than they say: %s', (_, counts, connectedFrom, expected) => {
    const { phases, reachedEveryReceiverAtLeast } = computeAlmSevereSpentReceipts(toReadings(counts), toRecord(0, connectedFrom));

    expect(phases.map(({ rtc }) => rtc)).toEqual(expected);
    expect(reachedEveryReceiverAtLeast === 'not-measured').toBe(expected.some((count) => count === 'not-measured'));
});

it('does not say how many arrived when a page that sends nothing counted one, which it relayed', () => {
    const spent = computeAlmSevereSpentReceipts(toReadings([0, 1, 1], [0, 0, 0], 'subscriber'), toRecord(0));

    expect(spent.reachedEveryReceiverAtLeast).toBe('not-measured');
    expect(spent.phases.map(({ rtc }) => rtc)).toEqual([0, 1, 0]);
});

it('says none when fewer waits ran out than commands went missing somewhere', () => {
    expect(computeAlmSevereSpentReceipts(toReadings([0, 0, 0]), toRecord(1)).reachedEveryReceiverAtLeast).toBe(0);
});
