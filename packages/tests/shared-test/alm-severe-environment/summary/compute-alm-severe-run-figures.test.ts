import { expect, it } from 'vitest';

import {
    computeAlmSevereRunFigures,
    type AlmSevereRunFigure
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/compute-alm-severe-run-figures.ts';
import { decodeAlmSevereSummaryFile } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/decode-alm-severe-summary-file.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { toPair, toRunFile, type RunFileInput } from './alm-severe-summary-file-fixture.ts';

function computeFigures(input: RunFileInput, refusalReasons: readonly string[] = []): readonly AlmSevereRunFigure[] {
    const file = decodeAlmSevereSummaryFile(toRunFile(input)).right;
    if (file?.kind !== 'run') {
        throw new Error('The fixture is no run file.');
    }
    return computeAlmSevereRunFigures(file, refusalReasons);
}

/** The values by measure of the phase's messages, or of the figures that are of no message. */
function toValues(figures: readonly AlmSevereRunFigure[], phase: string, messages: string) {
    return Object.fromEntries(
        figures
            .filter((figure) => figure.phase === phase && figure.messages === messages)
            .map(({ measure, value }) => [measure, value])
    );
}

function toReturn(cameBackBy: string, untilOnline: ApiJsonObject): ApiJsonObject {
    return { gaveUpBeforeNetworkReturned: true, cameBackBy, untilOnline, untilNormal: { live: { kind: 'not-judged' }, command: { kind: 'not-recovered' } } };
}

it('sum the counts of the pairs and take the shares of the sums, over offered and over scheduled apart', () => {
    const figures = computeFigures({
        measures: {
            deliveries: [
                toPair({ counts: [60, 60, 60, 54], twice: 2 }),
                // A sender that was cut off: all it offered arrived, and most of what was due was never offered.
                toPair({ sender: 'b', receiver: 'a', counts: [60, 20, 20, 18], twice: 1 }),
                toPair({ kind: 'live', counts: [300, 300, 0, 0], age: 'none' }),
                toPair({ phase: 'recovery', counts: [60, 60, 1, 1] })
            ],
            chargedRetries: [
                { phase: 'bad', kind: 'command', sender: 'a', retriesCharged: 4 },
                { phase: 'bad', kind: 'command', sender: 'b', retriesCharged: 3 }
            ]
        }
    });

    expect(toValues(figures, 'bad', 'command')).toMatchObject({
        scheduled: 120,
        offered: 80,
        arrived: 80,
        'arrived in time': 72,
        'arrived / offered': 1,
        'arrived / scheduled': 80 / 120,
        'in time / offered': 0.9,
        'in time / scheduled': 0.6,
        'copies received twice': 3,
        'retries charged by the sender': 7
    });
});

it('state the worst and the median pair of the ages, and count a pair without one beside them', () => {
    const figures = computeFigures({
        measures: {
            deliveries: [
                toPair({ age: { median: 30, p95: 900, max: 950 } }),
                toPair({ age: { median: 200, p95: 400, max: 5000, tooFewSamples: true } }),
                toPair({ age: { median: 10, p95: 50, max: 60 } }),
                toPair({ age: 'none' }),
                toPair({ kind: 'live', age: 'none' })
            ]
        }
    });

    expect(toValues(figures, 'bad', 'command')).toMatchObject({
        'median age, worst pair': 200,
        'median age, median pair': 30,
        'p95 age, worst pair': 900,
        'p95 age, median pair': 400,
        'highest age': 5000,
        'pairs to which nothing arrived': 1,
        'pairs whose p95 is their highest age, of under 20': 1
    });
    expect(toValues(figures, 'bad', 'live')).toMatchObject({
        'median age, worst pair': 'nothing-arrived',
        'p95 age, median pair': 'nothing-arrived',
        'highest age': 'nothing-arrived',
        'pairs to which nothing arrived': 1
    });
});

it('split the missing by how far they got, and count 0 of a refusal another run had', () => {
    const missing = {
        count: 10,
        neverAdmitted: { count: 1 },
        refused: [{ reason: 'expired', count: 2 }],
        keptBack: { count: 3 },
        noTrace: { count: 4 }
    };
    const figures = computeFigures({ measures: { deliveries: [toPair({ missing }), toPair({ missing })] } }, ['expired', 'gap']);

    expect(toValues(figures, 'bad', 'command')).toMatchObject({
        missing: 20,
        'missing: never admitted': 2,
        'missing: refused, expired': 4,
        'missing: refused, gap': 0,
        'missing: kept back': 6,
        'missing: no trace': 8
    });
});

it('keep the word of a recovery that has no time', () => {
    expect(toValues(computeFigures({}), 'whole run', 'none')).toMatchObject({
        'until online': 2000,
        'until back to normal, live': 1000,
        'until back to normal, command': 'not-recovered',
        'give-ups': 0,
        'first give-up after its connection was lost': 'none-gave-up',
        'reconnect until online': 'none-by-reconnect'
    });
});

it('count the give-ups by what brought the page back, and time only the returns the press made', () => {
    const wayBack = [{
        disconnections: 2,
        gaveUp: [{ afterMs: 52_000, beforeNetworkReturnedMs: 28_000, cameBackBy: 'trigger' }],
        triggeredReturns: [toReturn('trigger', { kind: 'online', afterMs: 3000 })]
    }, {
        disconnections: 1,
        gaveUp: [{ afterMs: 59_000, beforeNetworkReturnedMs: 28_000, cameBackBy: 'send' }],
        triggeredReturns: [toReturn('send', { kind: 'online', afterMs: 9000 })]
    }, {
        disconnections: 1,
        gaveUp: [{ afterMs: 55_000, beforeNetworkReturnedMs: 28_000, cameBackBy: 'trigger' }],
        triggeredReturns: [toReturn('trigger', { kind: 'online', afterMs: 4000 })]
    }];
    const values = toValues(computeFigures({ measures: { wayBack } }), 'whole run', 'none');

    expect(values).toMatchObject({
        'connections lost': 4,
        'give-ups': 3,
        'first give-up after its connection was lost': 52_000,
        'last give-up after its connection was lost': 59_000,
        'gave up, back by itself': 0,
        'gave up, back by send': 1,
        'gave up, back by trigger': 2,
        'gave up, not back': 0,
        'presses of reconnect': 3,
        'reconnect until online': 4000,
        'reconnect until back to normal, live': 'not-judged',
        'reconnect until back to normal, command': 'not-recovered'
    });
});

it('call the return not back when one page stayed away', () => {
    const wayBack = [{
        disconnections: 1,
        gaveUp: [{ afterMs: 1, beforeNetworkReturnedMs: 28_000, cameBackBy: 'not-back' }],
        triggeredReturns: [
            toReturn('trigger', { kind: 'online', afterMs: 3000 }),
            toReturn('not-back', { kind: 'not-recovered' })
        ]
    }];

    expect(toValues(computeFigures({ measures: { wayBack } }), 'whole run', 'none')).toMatchObject({
        'gave up, not back': 1,
        'reconnect until online': 'not-back'
    });
});

it('state the server\'s copies by phase, the tail\'s too, and a phase that was not measured as such', () => {
    const serverResends = [{ phase: 'bad', republications: 7, copiesPublishedAgain: 11 }, {
        phase: 'tail',
        republications: 'not-measured',
        copiesPublishedAgain: 'not-measured'
    }];
    const figures = computeFigures({ change: { serverResends } });

    expect(toValues(figures, 'bad', 'none')).toMatchObject({
        'messages the server published again': 7,
        'copies the server published again': 11,
        'online slots': 45,
        'online / judged slots': 0.75
    });
    expect(toValues(figures, 'tail', 'none')['copies the server published again']).toBe('not-measured');
});

it('counts and does not time the press on a page that was still trying as the network returned', () => {
    const wayBack = [{
        disconnections: 1,
        gaveUp: [{ afterMs: 90_000, beforeNetworkReturnedMs: 12_000, cameBackBy: 'trigger' }],
        triggeredReturns: [toReturn('trigger', { kind: 'online', afterMs: 3000 })]
    }, {
        disconnections: 1,
        gaveUp: [{ afterMs: 104_000, beforeNetworkReturnedMs: -2000, cameBackBy: 'not-back' }],
        triggeredReturns: [{ ...toReturn('not-back', { kind: 'not-recovered' }), gaveUpBeforeNetworkReturned: false }]
    }];

    expect(toValues(computeFigures({ measures: { wayBack } }), 'whole run', 'none')).toMatchObject({
        'last give-up before the network returned, below 0 after it': -2000,
        'presses of reconnect': 2,
        'presses on a page that gave up only after the network returned': 1,
        'reconnect until online': 3000
    });
});

it('state by carrier the messages whose receipt waits ran out, and how many of them arrived everywhere', () => {
    const spentReceipts = {
        phases: [{ phase: 'bad', rtc: 57, ws: 'not-measured' }],
        reachedEveryReceiverAtLeast: 50
    };
    const figures = computeFigures({ change: { spentReceipts } });

    expect(toValues(figures, 'bad', 'none')).toMatchObject({
        'messages whose receipt waits ran out on rtc': 57,
        'messages whose receipt waits ran out on ws': 'not-measured'
    });
    expect(toValues(figures, 'whole run', 'none'))
        .toMatchObject({ 'messages whose receipt waits ran out, and that reached every receiver, at least': 50 });
});

it('takes a page that did not recover for slower than one that could not be judged', () => {
    const wayBack = [toReturn('trigger', { kind: 'not-judged' }), toReturn('trigger', { kind: 'not-recovered' })]
        .map((triggered) => ({ disconnections: 1, gaveUp: [], triggeredReturns: [triggered] }));

    expect(toValues(computeFigures({ measures: { wayBack } }), 'whole run', 'none')['reconnect until online'])
        .toBe('not-recovered');
});
