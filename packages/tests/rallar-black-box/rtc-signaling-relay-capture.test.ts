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
        { ...relay, operation: 'undelivered' },
        { ...relay, status: 'error' }
    ];
    for (const row of rows) {
        expect(toSafeApiTimingRecord(JSON.stringify(row))).toBeUndefined();
    }
});
