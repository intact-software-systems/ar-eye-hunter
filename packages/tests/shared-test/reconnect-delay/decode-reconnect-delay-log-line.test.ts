import { describe, expect, it } from 'vitest';

import { decodeReconnectDelayLogLine } from '@shared-test/black-box-runner/reconnect-delay/decode-reconnect-delay-log-line.ts';

describe('decodeReconnectDelayLogLine', () => {
    it('decodes a timed JSON line, labelling it only when its status is error', () => {
        const lines = [
            '{"component":"postgres","operation":"pool","status":"error","atEpochMs":21000,"error":{"code":"ECONNREFUSED"}}',
            '{"component":"postgres","operation":"pool","status":"ok","atEpochMs":23000}',
            '{"status":"error","atEpochMs":24000}'
        ];

        expect(lines.map((line) => decodeReconnectDelayLogLine(line).right)).toEqual([
            { atEpochMs: 21_000, errorLabel: 'postgres/pool', message: '{"code":"ECONNREFUSED"}' },
            { atEpochMs: 23_000, errorLabel: null, message: '""' },
            { atEpochMs: 24_000, errorLabel: 'undefined/undefined', message: '""' }
        ]);
    });

    it('refuses a malformed line', () => {
        const lines = ['{"component":"postgres","atEpochMs":', 'PostgresError: connection timeout'];

        expect(lines.map((line) => decodeReconnectDelayLogLine(line).left)).toEqual(
            lines.map(() => expect.any(Error))
        );
    });

    it('refuses a JSON line without its own numeric time', () => {
        const lines = [
            '{"component":"postgres","operation":"pool","status":"error"}',
            '{"status":"error","atEpochMs":"21000"}',
            ' {"status":"error","atEpochMs":21000}',
            '[{"atEpochMs":21000}]'
        ];

        expect(lines.map((line) => decodeReconnectDelayLogLine(line).left)).toEqual(
            lines.map(() => expect.any(Error))
        );
    });
});
