import { expect, it } from 'vitest';

import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { computeMixedQualification } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

import { readFleetEvents } from '../../../../../scripts/hosted-rallar/mixed-rtc/read-fleet-events.ts';
import { createTimedTrial } from './create-trial.ts';

it('measures both rendezvous phases and last inbound delivery on each receiver clock across streamed rounds', async () => {
    const trial = createTimedTrial();
    const response = new Response(trial.events.toReversed().map((row) => JSON.stringify(row)).join('\n'));
    const events = await readFleetEvents(response, trial.runId);
    const report = computeFleetReceipts({ ...trial, events });
    expect(report.passed).toBe(true);
    expect(report.timing).toEqual({
        connectionMs: { measured: 3, median: 11, p95: 12, max: 12 },
        layoutMs: { measured: 3, median: 20, p95: 20, max: 20 },
        deliveryMs: { measured: 3, median: 2, p95: 6, max: 6 }
    });
});

it('withholds shared readiness and delivery timing when receivers disagree on the ready round', () => {
    const trial = createTimedTrial();
    const arrivedAgentIds = [...trial.roster.github, ...trial.roster.cloudflare];
    const resolution = { outcome: 'released', arrivedAgentIds, layoutStatus: 'ready' };
    const events = trial.events.filter((row) => row.agentId !== 'github-01' || ![5, 7].includes(row.value.history.ordinal))
        .map((row) =>
            row.agentId === 'github-01' && row.value.history.ordinal === 4
                ? { ...row, value: { ...row.value, payload: { barrierId: 'mixed-layout-1', resolution } } }
                : row
        );
    const report = computeFleetReceipts({ ...trial, events });
    expect(report.delivery).toEqual(computeFleetReceipts(trial).delivery);
    expect(report.passed).toBe(true);
    expect(report.timing).toMatchObject({
        connectionMs: { measured: 3 },
        layoutMs: { measured: 0, median: null, p95: null, max: null },
        deliveryMs: { measured: 0, median: null, p95: null, max: null }
    });
});

it('preserves earlier phases when an inbound message is missing, duplicated or from a different runtime', () => {
    const trial = createTimedTrial();
    const last = trial.events.at(-1)!;
    const others = trial.events.slice(0, -1);
    const foreign = { ...last, value: { ...last.value, history: { ...last.value.history, generation: 2 } } };
    for (const events of [others, [...trial.events, last], [...others, foreign]]) {
        expect(computeFleetReceipts({ ...trial, events }).timing).toMatchObject({
            connectionMs: { measured: 3 },
            layoutMs: { measured: 3 },
            deliveryMs: { measured: 2, median: 3 }
        });
    }
});

it('rejects mixed clocks, reversed times and broken rounds without changing delivery results', () => {
    const trial = createTimedTrial();
    const events = trial.events;
    for (
        const changed of [
            [...events, events[0]],
            [{ ...events[0], runId: 'other' }, ...events.slice(1)],
            [{ ...events[0], value: { ...events[0].value, eventId: events[1].value.eventId } }, ...events.slice(1)],
            [{ ...events[0], value: { ...events[0].value, atEpochMs: 101000 } }, ...events.slice(1)],
            [{ ...events[0], value: { ...events[0].value, history: { ...events[0].value.history, runtimeId: 'foreign' } } }, ...events.slice(1)],
            events.filter((_, i) => i !== 4)
        ]
    ) {
        const report = computeFleetReceipts({ ...trial, events: changed });
        expect(report.passed).toBe(true);
        expect(report.timing.layoutMs.measured).toBe(2);
        expect(report.timing.deliveryMs.measured).toBe(2);
    }
});

it('keeps scoped timing available after controller failure and excludes private or inconsistent summaries', () => {
    const trial = createTimedTrial();
    const fleet = computeMixedFleet('2', '1')!;
    const { runId } = trial;
    const report = computeFleetReceipts({ ...trial, rows: [] });
    const evidence = {
        runId,
        fleet,
        outcome: { runId, github: 2, cloudflare: 1, cloudflareOwner: 'cli', controllerSucceeded: false },
        ice: undefined,
        cloudflare: []
    };
    const { timing } = report;
    const qualify = (value: object) => computeMixedQualification({ ...evidence, receipts: decodeJsonValue({ runId, ...report, timing: value }) });
    expect(qualify(timing)).toMatchObject({
        stopReason: 'controller',
        timing: {
            connectionMs: { measured: 3 },
            layoutMs: { measured: 3 },
            deliveryMs: { measured: 0, median: null, p95: null, max: null }
        }
    });
    for (
        const invalid of [
            { ...timing, sessionId: 'private' },
            { ...timing, connectionMs: { ...timing.connectionMs, measured: 4 } },
            { ...timing, layoutMs: { ...timing.layoutMs, p95: 1 } },
            { ...timing, deliveryMs: { ...timing.deliveryMs, max: 0 } }
        ]
    ) {
        expect(qualify(invalid).timing).toBeUndefined();
    }
});
