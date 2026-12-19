import { expect, it } from 'vitest';

import { toSafeApiTimingRecord } from '../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';

const login = {
    type: 'rallar.timing',
    component: 'auth',
    operation: 'login',
    status: 'ok',
    httpStatus: 200,
    durationMs: 31,
    atEpochMs: 1234
};

it('captures login phase durations without exporting credentials or request context', () => {
    const phases = {
        ingressMs: 0,
        lookupMs: 1,
        admissionMs: 10,
        verificationMs: 12,
        sessionIssueMs: 6,
        responseMs: 1.5,
        otherMs: 0.5
    };
    const line = JSON.stringify({
        ...login,
        traceId: 'login-123',
        requestId: 'private',
        sessionId: 'private',
        path: '/api/private',
        details: { ...phases, password: 'private', username: 'private', clientId: 'private' }
    });

    expect(toSafeApiTimingRecord(line)).toEqual({ ...login, traceId: 'login-123', details: phases });
});

it('preserves only observed numeric login phases on failure and rejects unrelated operations', () => {
    const denied = { ...login, status: 'error', httpStatus: 401 };
    const details = { lookupMs: 2, verificationMs: 'private', admissionMs: -1 };

    expect(toSafeApiTimingRecord(JSON.stringify({ ...denied, traceId: 'invalid.trace', details }))).toEqual({
        ...denied,
        details: { lookupMs: 2 }
    });
    expect(toSafeApiTimingRecord(JSON.stringify({ ...login, operation: 'private', details }))).toBeUndefined();
});
