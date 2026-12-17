import { expect, it } from 'vitest';

import { toSafeApiTimingRecord } from '../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';
import {
    joinRtcApiTiming,
    summarizeSignal,
    type Message
} from '../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/join-rtc-api-timing.ts';

const phases = { ordinal: 1, startedAtEpochMs: 100, returnedAtEpochMs: 103, requestedMs: 200, heldMs: 201.5 };
const dispatch = {
    type: 'rallar.timing',
    component: 'rtc-signaling-dispatch',
    operation: 'deliver',
    status: 'ok',
    traceId: 'trace-1',
    atEpochMs: 305,
    durationMs: 204.7,
    details: { senderId: 'origin', msgId: 'offer-1', ...phases }
};

it('joins worker timing without disclosing payloads or inferring receipt from handler completion', () => {
    const row = toSafeApiTimingRecord(JSON.stringify({
        ...dispatch,
        sessionId: 'private',
        details: { ...dispatch.details, candidate: 'private', sdp: 'private' }
    }));
    expect(row).toEqual(dispatch);
    if (!row) {
        throw new Error('Missing worker timing');
    }
    const message: Message = { transport: [], server: [] };
    const joins = new Map([['["origin","offer-1","trace-1"]', { target: 'recipient', message }]]);
    joinRtcApiTiming(joins, [row, { ...row, traceId: 'other' }]);
    expect(summarizeSignal(message)).toEqual({
        transport: [],
        outcome: 'unknown',
        server: [{
            source: 'rtc-signaling-dispatch',
            stage: 'deliver',
            status: 'ok',
            atEpochMs: 305,
            durationMs: 204.7,
            dispatch: phases
        }]
    });
});

it('rejects incomplete or reversed dispatch intervals', () => {
    for (
        const invalid of [
            { ordinal: 0 },
            { startedAtEpochMs: 104 },
            { returnedAtEpochMs: 306 },
            { requestedMs: -1 },
            { heldMs: undefined },
            { heldMs: 205 }
        ]
    ) {
        const details = { ...dispatch.details, ...invalid };
        expect(toSafeApiTimingRecord(JSON.stringify({ ...dispatch, details }))).toBeUndefined();
    }
});
