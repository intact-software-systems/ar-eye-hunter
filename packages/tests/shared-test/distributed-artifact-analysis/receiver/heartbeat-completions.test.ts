import { computeHeartbeatCompletions } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-heartbeat-completions.ts';
import { computeHeartbeatWaits } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-heartbeat-waits.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { expect, it } from 'vitest';

const window = { pressureStartedAtEpochMs: 1000, firstCleanupAtEpochMs: 60000 };
const events: ApiJsonObject[] = [
    { kind: 'started', ordinal: 1, scope: 'session', atEpochMs: 1000 },
    { kind: 'phase', ordinal: 1, operation: 'wait-completion', durationMs: 30001.5, atEpochMs: 32002 },
    { kind: 'finished', ordinal: 1, status: 503, aborted: false, durationMs: 31004, atEpochMs: 32004 }
];
const input = { ...window, replicaIndex: 0, heartbeats: computeHeartbeatWaits({ ...window, events }) };
const type = 'CLIENT_SESSION_HEARTBEAT';
const wait = {
    component: 'app-inbox-phase',
    operation: 'wait-completion',
    requestId: 'private-identity',
    status: 'error',
    durationMs: 30001.5,
    atEpochMs: 32000,
    details: { type, waitMaxElapsedMsecs: 30000 }
};
const poll = { ...wait, operation: 'wait-poll', status: 'ok', atEpochMs: 31000, details: { type, queueObservation: 'NEW' } };
const fallback = { ...wait, operation: 'wait-fallback', status: 'ok', atEpochMs: 32003 };
const transaction = { ...wait, status: 'ok', operation: 'transaction', atEpochMs: 40000, details: { type, queueAgeMs: 38000, beginWaitMs: 33 } };
const handler = { ...transaction, operation: 'handler-action', atEpochMs: 40004 };

it('links a unique local deadline to a later worker on another replica without exposing identity', () => {
    const report = computeHeartbeatCompletions({
        ...input,
        records: [
            [wait, poll, { ...poll, atEpochMs: 25000, details: { type, queueObservation: 'RESERVED' } }, fallback],
            [
                { ...transaction, status: 'error' },
                { ...handler, status: 'error' },
                { ...handler, component: 'app-inbox-handler', operation: type },
                transaction,
                handler
            ]
        ]
    });
    expect(report).toMatchObject({
        responses503: 1,
        unmatched: 0,
        ambiguous: 0,
        fallbacks: 1,
        lastPoll: { new: 1, reserved: 0 },
        waitBudgetMs: { measured: 1, median: 30000 },
        handlerActionOkAfterResponseMs: { measured: 1, median: 8000 },
        transactions: { ok: 1, error: 1, queueAgeMs: { measured: 2, max: 38000 }, beginWaitMs: { max: 33 } }
    });
    expect(JSON.stringify(report)).not.toContain(wait.requestId);
});

it('rejects ambiguous wait candidates, reused requests and duplicate worker successes', () => {
    for (
        const records of [
            [[wait, { ...wait, requestId: 'other' }, fallback]],
            [[wait, fallback], [wait]],
            [[wait, fallback], [handler, handler]]
        ]
    ) {
        expect(computeHeartbeatCompletions({ ...input, records })).toMatchObject({ ambiguous: 1, fallbacks: 0 });
    }
    const duplicated = [...events, ...events.map((event) => ({ ...event, ordinal: 2 }))];
    const heartbeats = computeHeartbeatWaits({ ...window, events: duplicated });
    expect(computeHeartbeatCompletions({ ...input, heartbeats, records: [[wait, fallback]] }))
        .toMatchObject({ ambiguous: 2, fallbacks: 0 });
});

it('keeps coverage gaps explicit and excludes other replicas, unrelated waits and post-cleanup outcomes', () => {
    for (
        const records of [
            [[], [wait, fallback]],
            [[wait]],
            [[{ ...wait, atEpochMs: 31999 }, fallback]],
            [[{ ...wait, durationMs: 30001 }, fallback]],
            [[{ ...wait, details: { type: 'GROUP_PRESENCE_HEARTBEAT' } }, fallback]]
        ]
    ) {
        expect(computeHeartbeatCompletions({ ...input, records })).toMatchObject({ unmatched: 1, fallbacks: 0 });
    }
    const records = [[wait, fallback], [{ ...handler, atEpochMs: window.firstCleanupAtEpochMs }]];
    expect(computeHeartbeatCompletions({ ...input, records })).toMatchObject({
        fallbacks: 1,
        handlerActionOkAfterResponseMs: { measured: 0 },
        lastPoll: { otherOrMissing: 1 }
    });
    expect(computeHeartbeatCompletions({ ...input, records, pressureStartedAtEpochMs: null })).toBeNull();
});

it('counts worker success before the HTTP response separately from missing and later completion', () => {
    const records = [[wait, fallback], [{ ...handler, atEpochMs: 31914 }]];
    expect(computeHeartbeatCompletions({ ...input, records })).toMatchObject({
        fallbacks: 1,
        handlerActionOkBeforeResponseMs: { measured: 1, median: 90 },
        handlerActionOkAfterResponseMs: { measured: 0 }
    });
    const simultaneous = [[wait, fallback], [{ ...handler, atEpochMs: 32004 }]];
    expect(computeHeartbeatCompletions({ ...input, records: simultaneous })).toMatchObject({
        handlerActionOkBeforeResponseMs: { measured: 0 },
        handlerActionOkSameMillisecond: 1,
        handlerActionOkAfterResponseMs: { measured: 0 }
    });
});
