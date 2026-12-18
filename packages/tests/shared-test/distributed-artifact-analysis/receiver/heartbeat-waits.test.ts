import { computeHeartbeatWaits } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-heartbeat-waits.ts';
import { expect, it } from 'vitest';

const window = { pressureStartedAtEpochMs: 1000, firstCleanupAtEpochMs: 50000 };
const start = { kind: 'started', ordinal: 1, atEpochMs: 1000, scope: 'group' };
const phase = { kind: 'phase', ordinal: 1, atEpochMs: 2000, operation: 'transaction-wait', durationMs: 123.5 };
const finish = { kind: 'finished', ordinal: 1, atEpochMs: 41000, durationMs: 39999.7, status: 200, aborted: false };

it('assigns overlapping heartbeat observations to the request start and preserves repeated waits and nested spans separately', () => {
    const report = computeHeartbeatWaits({
        ...window,
        events: [
            start,
            phase,
            { ...phase, atEpochMs: 4000, durationMs: 12 },
            { ...start, ordinal: 2, scope: 'session', atEpochMs: 5000 },
            { ...start, ordinal: 3, atEpochMs: 25000 },
            { ...finish, ordinal: 2, status: 401, atEpochMs: 26000, durationMs: 21000 },
            { ...finish, ordinal: 3, status: 0, aborted: true, atEpochMs: 27000, durationMs: 2000 },
            { ...phase, operation: 'wait-completion', atEpochMs: 40999, durationMs: 39990 },
            finish
        ]
    });
    expect(report).toMatchObject({
        all: { started: 3, completed: 3, unfinished: 0, aborted: 1, statuses: { 0: 1, 200: 1, 401: 1 }, requestMs: { measured: 3, median: 21000 } },
        early: {
            started: 1,
            operations: {
                'transaction-wait': { requests: 1, durationMs: { measured: 2, median: 67.75 } },
                'wait-completion': { requests: 1, durationMs: { max: 39990 } }
            }
        },
        middle: { started: 1, statuses: { 401: 1 } },
        late: { started: 1, statuses: { 0: 1 } }
    });
    expect(report?.requests[0]).toMatchObject({
        scope: 'group',
        startAfterPressureMs: 0,
        finishAfterPressureMs: 40000,
        phases: [{ operation: 'transaction-wait', durationMs: 123.5, observedAfterPressureMs: 1000 }, { operation: 'transaction-wait', durationMs: 12 }, {
            operation: 'wait-completion',
            durationMs: 39990
        }]
    });
    expect(report?.requests[1]).toMatchObject({ scope: 'session', phases: [] });
});

it('retains unfinished and pre-existing heartbeats without claiming responses at cleanup or inventing a pressure offset', () => {
    const events = [{ ...start, atEpochMs: 900 }, phase, { ...finish, atEpochMs: 50000 }, { ...start, ordinal: 2, atEpochMs: 50000 }];
    expect(computeHeartbeatWaits({ ...window, events })).toMatchObject({
        all: { started: 1, completed: 0, unfinished: 1, requestMs: { measured: 0, median: null } },
        early: { started: 0 },
        requests: [{ startAfterPressureMs: -100, finishAfterPressureMs: null, status: null, aborted: null, durationMs: null }]
    });
    expect(computeHeartbeatWaits({ ...window, events, pressureStartedAtEpochMs: null })).toMatchObject({
        all: { started: 1 },
        early: null,
        middle: null,
        late: null,
        requests: [{ startAfterPressureMs: null }]
    });
    expect(computeHeartbeatWaits({ ...window, events, firstCleanupAtEpochMs: null })).toBeNull();
});

it('refuses ambiguous lifecycle evidence and invalid phase or response metadata', () => {
    for (
        const events of [
            [phase],
            [start, start],
            [start, finish, finish],
            [start, { ...phase, atEpochMs: 999 }],
            [start, { ...phase, operation: 'untrusted' }],
            [start, { ...phase, durationMs: -1 }],
            [start, { ...finish, status: 600 }],
            [{ ...start, scope: 'private' }]
        ]
    ) {
        expect(() => computeHeartbeatWaits({ ...window, events })).toThrow(/heartbeat/);
    }
});

it('separates unreleased selections from incomplete HTTP requests and clips holds at cleanup', () => {
    const select = { kind: 'selected', ordinal: 1, atEpochMs: 1000 };
    const release = { ...phase, operation: 'before-handler', atEpochMs: 40351, durationMs: 39351 };
    const completed = computeHeartbeatWaits({ ...window, events: [start, select, release, finish] });
    expect(completed?.early).toMatchObject({
        requestMs: { measured: 1, median: 39999.7 },
        operations: { 'before-handler': { durationMs: { median: 39351 } } }
    });
    const events = [start, select, { ...start, ordinal: 2 }, { ...select, ordinal: 2 }, { ...start, ordinal: 3 }, release, {
        ...release,
        ordinal: 2,
        atEpochMs: 50000
    }];
    expect(computeHeartbeatWaits({ ...window, events })).toMatchObject({
        early: { holds: { selected: 2, released: 1, censored: 1 }, unfinished: 3 },
        requests: [{ hold: 'released' }, { hold: 'selected' }, { hold: null }]
    });
    for (const invalid of [[start, release], [start, select, select], [start, select, release, release]]) {
        expect(() => computeHeartbeatWaits({ ...window, events: invalid })).toThrow(/heartbeat/);
    }
});
