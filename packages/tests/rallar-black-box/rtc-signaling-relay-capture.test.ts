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
        { ...relay, details: { ...relay.details, currentnessMs: 'private' } },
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
    const sample = { ...relay.details, socketSendMs: 0, currentnessMs: 3, queryCount: 1, queryPreSendMs: 1, queryResponseMs: 2, queryCompletionMs: 0 };
    for (const invalid of [{ queryCount: 0 }, { queryCount: 1.5 }, { queryPreSendMs: -1 }, { queryResponseMs: 'private' }, { queryCompletionMs: undefined }]) {
        expect(toSafeApiTimingRecord(JSON.stringify({ ...relay, details: { ...sample, ...invalid } }))).toBeUndefined();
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
