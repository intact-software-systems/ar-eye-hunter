import { describe, expect, it } from 'vitest';

import { decodeReconnectProcessEvent } from '@shared-test/black-box-runner/reconnect-delay/decode-reconnect-process-event.ts';

describe('decodeReconnectProcessEvent', () => {
    it('decodes each line an API process appends', () => {
        const lines = [
            '{"kind":"renewal-answered","atEpochMs":1010,"sentAtEpochMs":1000,"leaseExpiresAtEpochMs":121005}',
            '{"kind":"renewal-sent","atEpochMs":1000}',
            '{"kind":"renewal-failed","atEpochMs":6000,"sentAtEpochMs":1000,"outcome":"lease-lost"}',
            '{"kind":"renewal-held","atEpochMs":11000}',
            '{"kind":"health-shutdown","atEpochMs":121000}',
            '{"kind":"socket-open","atEpochMs":500,"sessionId":"session-1"}',
            '{"kind":"socket-close","atEpochMs":121050,"sessionId":"session-1"}'
        ];

        expect(lines.map((line) => decodeReconnectProcessEvent(line).right)).toEqual([
            { kind: 'renewal-answered', atEpochMs: 1010, sentAtEpochMs: 1000, leaseExpiresAtEpochMs: 121005 },
            { kind: 'renewal-sent', atEpochMs: 1000 },
            { kind: 'renewal-failed', atEpochMs: 6000, sentAtEpochMs: 1000, outcome: 'lease-lost' },
            { kind: 'renewal-held', atEpochMs: 11000 },
            { kind: 'health-shutdown', atEpochMs: 121000 },
            { kind: 'socket-open', atEpochMs: 500, sessionId: 'session-1' },
            { kind: 'socket-close', atEpochMs: 121050, sessionId: 'session-1' }
        ]);
    });

    it('refuses a line that is not exactly one known event', () => {
        const lines = [
            'not json',
            '{"kind":"renewal-attempted","atEpochMs":1}',
            '{"kind":"renewal-failed","atEpochMs":1,"sentAtEpochMs":1}',
            '{"kind":"renewal-held","atEpochMs":1,"extra":true}',
            '{"kind":"socket-open","atEpochMs":1}',
            '{"kind":"renewal-answered","atEpochMs":1,"sentAtEpochMs":-1,"leaseExpiresAtEpochMs":2}'
        ];

        expect(lines.map((line) => decodeReconnectProcessEvent(line).left)).toEqual(
            lines.map(() => expect.any(Error))
        );
    });
});
