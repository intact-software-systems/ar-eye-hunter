import { expect, it } from 'vitest';

import { toSafeApiTimingRecord } from '../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';

const relay = {
    type: 'rallar.timing',
    component: 'rtc-signaling-relay',
    operation: 'local-send',
    status: 'ok',
    sessionId: 'recipient',
    traceId: 'trace-offer-1',
    atEpochMs: 10_000,
    durationMs: 3,
    details: { msgId: 'offer-1', senderId: 'origin', recipientCount: 1, sentCount: 1 }
};

it.each(
    [
        ['local-send', 'ok', 1],
        ['cluster-notice', 'ok', 0],
        ['cluster-notice', 'ok', 1],
        ['cluster-notice', 'error', 0],
        ['undelivered', 'ok', 0]
    ] as const
)('keeps %s %s with %i local sends without disclosing signal contents', (operation, status, sentCount) => {
    const expected = { ...relay, operation, status, details: { ...relay.details, sentCount } };
    const line = JSON.stringify({
        ...expected,
        error: { message: 'private failure' },
        path: '/api/unrelated',
        details: { ...expected.details, candidate: 'private', sdp: 'private', clientId: 'unrelated' }
    });
    expect(toSafeApiTimingRecord(line)).toEqual(expected);
});

it('discards malformed or inconsistent relay observations', () => {
    const rows = [
        { ...relay, operation: 'unrecognized' },
        { ...relay, sessionId: 'not an identity' },
        { ...relay, traceId: '' },
        { ...relay, details: { ...relay.details, msgId: undefined } },
        { ...relay, details: { ...relay.details, senderId: 'not an identity' } },
        { ...relay, details: { ...relay.details, recipientCount: 0 } },
        { ...relay, details: { ...relay.details, sentCount: 0.5 } },
        { ...relay, details: { ...relay.details, sentCount: 0 } },
        { ...relay, details: { ...relay.details, socketSendMs: -1 } },
        { ...relay, operation: 'cluster-notice', details: { ...relay.details, publicationMs: null } },
        { ...relay, details: { ...relay.details, publicationMs: 1 } },
        { ...relay, operation: 'undelivered' },
        { ...relay, status: 'error' }
    ];
    for (const row of rows) {
        expect(toSafeApiTimingRecord(JSON.stringify(row))).toBeUndefined();
    }
});

const identity = { senderId: 'origin', msgId: 'ice-1', publisherId: 'replica-A' };
const queue = { ...relay, component: 'rtc-signaling-queue', operation: 'dequeued', details: { ...identity, queueAgeMs: 30, expiresAtMs: 30000 } };
const receiver = {
    ...relay,
    component: 'rtc-signaling-receiver',
    operation: 'local-send',
    details: { ...identity, receiverId: 'replica-B', sentCount: 1, socketGenerationStartedAtEpochMs: 100 }
};

it('preserves queue age, expiry and destination socket evidence without ICE or SDP payloads', () => {
    const expired = { ...relay, operation: 'expired-before-dispatch', details: { ...relay.details, recipientCount: 0, sentCount: 0 } };
    for (const row of [queue, receiver, expired]) {
        const safe = toSafeApiTimingRecord(JSON.stringify({ ...row, details: { ...row.details, candidate: 'private', sdp: 'private' } }));
        expect(safe?.details).toEqual(row.details);
    }
});

it('discards malformed or partial query timings', () => {
    const sample = { ...relay.details, socketSendMs: 0, queryCount: 1, queryPreSendMs: 1, queryResponseMs: 2, queryCompletionMs: 0 };
    for (
        const invalid of [
            { queryCount: 0 },
            { queryCount: 1.5 },
            { queryPreSendMs: -1 },
            { queryResponseMs: 'private' },
            { queryCompletionMs: undefined },
            { roomReadQueryCount: 0, roomReadMs: 1 },
            { roomReadQueryCount: 1 },
            { roomReadMs: 1 },
            { roomReadQueryCount: 1, roomReadMs: -1 }
        ]
    ) {
        expect(toSafeApiTimingRecord(JSON.stringify({ ...relay, details: { ...sample, ...invalid } }))).toBeUndefined();
    }
    // Nothing is read for a signal that expired first.
    const read = { recipientCount: 0, sentCount: 0, roomReadQueryCount: 1, roomReadMs: 1 };
    const expired = { ...relay, operation: 'expired-before-dispatch', details: { ...relay.details, ...read } };
    expect(toSafeApiTimingRecord(JSON.stringify(expired))).toBeUndefined();
});

it('keeps the queries of a relay\'s room read apart from its other queries', () => {
    const other = { queryCount: 1, queryPreSendMs: 1, queryResponseMs: 2, queryCompletionMs: 0 };
    for (const queries of [{}, other]) {
        const details = { ...relay.details, ...queries, roomReadQueryCount: 2, roomReadMs: 3 };
        expect(toSafeApiTimingRecord(JSON.stringify({ ...relay, details }))?.details).toEqual(details);
    }
});

it('rejects malformed queue and receiver evidence', () => {
    for (
        const row of [
            { ...queue, details: { ...queue.details, queueAgeMs: -1 } },
            { ...queue, operation: 'unknown' },
            { ...receiver, details: { ...receiver.details, receiverId: 'invalid id' } },
            { ...receiver, details: { ...receiver.details, sentCount: 0 } },
            { ...receiver, details: { ...receiver.details, socketGenerationStartedAtEpochMs: -1 } }
        ]
    ) {
        expect(toSafeApiTimingRecord(JSON.stringify(row))).toBeUndefined();
    }
});

const work = {
    type: 'rallar.timing',
    component: 'rtc-topology-work',
    operation: 'recompute',
    status: 'ok',
    durationMs: 2.5,
    atEpochMs: 300,
    traceId: 'trace-1',
    applicationId: 'app',
    workspaceId: 'workspace',
    groupId: 'room'
};
const accepted = {
    workKind: 'rtt-refresh',
    decision: 'accepted',
    outcome: 'write',
    reason: 'layout-at-minimum-age',
    layoutAgeMs: 1000,
    groupRevision: 6,
    presenceRevision: 4,
    overlayVersion: 2,
    planChange: 'reshape',
    reshapeReason: 'refinement'
};

it('retains only committed recompute evidence for the scoped room and trace', () => {
    for (
        const details of [
            accepted,
            { workKind: 'group-revision', decision: 'skipped-fingerprint', groupRevision: 1, presenceRevision: 0 },
            { workKind: 'reshape-due', decision: 'accepted', outcome: 'write', overlayVersion: 2, groupRevision: 3, presenceRevision: 1, planChange: 'attach' },
            {
                workKind: 'dead-link-report',
                decision: 'accepted',
                outcome: 'write',
                overlayVersion: 2,
                groupRevision: 3,
                presenceRevision: 1,
                planChange: 'repair'
            },
            {
                workKind: 'rtt-refresh',
                decision: 'held-young-layout',
                reason: 'layout-younger-than-minimum-age',
                layoutAgeMs: 0,
                groupRevision: 2,
                presenceRevision: 1
            }
        ]
    ) {
        const line = JSON.stringify({ ...work, serviceId: 'private', details: { ...details, heldReshapeReasons: 'private', other: 'private' } });
        expect(toSafeApiTimingRecord(line)).toEqual({ ...work, details });
    }
});

it('rejects malformed recompute enums, counters and inconsistent decisions', () => {
    for (
        const invalid of [
            { workKind: 'private' },
            { workKind: 'group-revision' },
            { decision: 'unknown' },
            { outcome: 'private' },
            { reason: 'private' },
            { planChange: 'private' },
            { reshapeReason: 'private' },
            { groupRevision: -1 },
            { overlayVersion: 1.4 },
            { presenceRevision: null },
            { layoutAgeMs: 'private' },
            { decision: 'skipped-unchanged' },
            { planChange: 'repair' },
            { overlayVersion: undefined }
        ]
    ) {
        expect(toSafeApiTimingRecord(JSON.stringify({ ...work, details: { ...accepted, ...invalid } }))).toBeUndefined();
    }
});

it.each([
    { ...accepted, reason: undefined, layoutAgeMs: undefined },
    { workKind: 'rtt-refresh', decision: 'skipped-frozen', reason: 'no-active-layout', groupRevision: 6, presenceRevision: 4 },
    { ...accepted, layoutAgeMs: -1 }
])('rejects an impossible RTT promotion reason on $decision', (details) => {
    expect(toSafeApiTimingRecord(JSON.stringify({ ...work, details }))).toBeUndefined();
});

it.each([
    { ...accepted, reason: 'no-active-layout', layoutAgeMs: undefined },
    { ...accepted, reason: 'presence-advanced', layoutAgeMs: -1 },
    { ...accepted, reason: 'topology-inputs-changed', layoutAgeMs: -1 },
    {
        workKind: 'rtt-refresh',
        decision: 'held-young-layout',
        reason: 'layout-younger-than-minimum-age',
        layoutAgeMs: -1,
        groupRevision: 6,
        presenceRevision: 4,
        overlayVersion: 1
    },
    { workKind: 'rtt-refresh', decision: 'skipped-frozen', groupRevision: 6, presenceRevision: 4 }
])('preserves observable RTT decisions including clock skew on $decision', (details) => {
    expect(toSafeApiTimingRecord(JSON.stringify({ ...work, details }))).toEqual({ ...work, details });
});
