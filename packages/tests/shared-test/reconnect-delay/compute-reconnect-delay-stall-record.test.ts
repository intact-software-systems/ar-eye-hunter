import { describe, expect, it } from 'vitest';

import { computeReconnectDelayStallProcess } from '@shared-test/black-box-runner/reconnect-delay/compute-reconnect-delay-stall-record.ts';

const WINDOW = { pausedAtEpochMs: 20_000, unpausedAtEpochMs: 25_000, observedUntilEpochMs: 151_000 };
const NO_ERRORS = { 'app-inbox': 0, 'pool-or-connection': 0, timeout: 0, other: 0 };

describe('computeReconnectDelayStallProcess', () => {
    it('picks the renewal answered before the stall, the one in flight across it, and the next', () => {
        const process = computeReconnectDelayStallProcess({
            port: 18981,
            window: WINDOW,
            events: [
                { kind: 'renewal-sent', atEpochMs: 10_000 },
                { kind: 'renewal-answered', atEpochMs: 10_004, sentAtEpochMs: 10_000, leaseExpiresAtEpochMs: 130_000 },
                { kind: 'renewal-sent', atEpochMs: 20_500 },
                { kind: 'renewal-answered', atEpochMs: 25_040, sentAtEpochMs: 20_500, leaseExpiresAtEpochMs: 140_500 },
                { kind: 'renewal-sent', atEpochMs: 30_500 },
                { kind: 'renewal-answered', atEpochMs: 30_503, sentAtEpochMs: 30_500, leaseExpiresAtEpochMs: 150_500 }
            ],
            logText: ''
        });

        expect(process).toEqual({
            port: 18981,
            renewalBefore: { sentAtEpochMs: 10_000, answeredAtEpochMs: 10_004, latencyMs: 4 },
            renewalAcross: { sentAtEpochMs: 20_500, answeredAtEpochMs: 25_040, latencyMs: 4_540 },
            renewalAfter: { sentAtEpochMs: 30_500, answeredAtEpochMs: 30_503, latencyMs: 3 },
            renewalSendsDuringStall: [20_500],
            renewalFailures: [],
            healthShutdownAtEpochMs: null,
            socketCloses: [],
            logErrors: [],
            errorCountsByKind: { during: NO_ERRORS, after: NO_ERRORS }
        });
    });

    it('keeps a failed renewal and a socket close from the pause on', () => {
        const process = computeReconnectDelayStallProcess({
            port: 18981,
            window: WINDOW,
            events: [
                { kind: 'socket-close', atEpochMs: 5_000, sessionId: 'session-early' },
                { kind: 'renewal-sent', atEpochMs: 21_000 },
                { kind: 'renewal-failed', atEpochMs: 26_000, sentAtEpochMs: 21_000, outcome: 'lease-lost' },
                { kind: 'health-shutdown', atEpochMs: 26_001 },
                { kind: 'socket-close', atEpochMs: 26_050, sessionId: 'session-1' }
            ],
            logText: ''
        });

        expect(process.renewalSendsDuringStall).toEqual([21_000]);
        expect(process.renewalFailures).toEqual([{ sentAtEpochMs: 21_000, atEpochMs: 26_000, outcome: 'lease-lost' }]);
        expect(process.healthShutdownAtEpochMs).toBe(26_001);
        expect(process.socketCloses).toEqual([{ atEpochMs: 26_050, sessionId: 'session-1' }]);
    });

    it('has no renewal across a stall none was sent in, and counts log errors by kind and phase', () => {
        const logText = [
            '{"component":"app-inbox","operation":"attempt","status":"error","atEpochMs":19000}',
            '{"component":"postgres","operation":"pool","status":"error","atEpochMs":21000}',
            'PostgresError: connection timeout',
            '    at stack (file.ts:1:1)',
            '12 |     throw new SomeError(',
            '{"component":"postgres","operation":"pool","status":"error","atEpochMs":22000}',
            '{"component":"postgres","operation":"pool","status":"ok","atEpochMs":23000}',
            '{"component":"app-inbox-phase","operation":"transaction","status":"error","atEpochMs":26000}',
            'RTC topology delivery heartbeat timed out. Keeping the confirmed lease until its deadline',
            'Presence expiry reconciliation failed: write CONNECTION_CLOSED',
            '{"component":"late","operation":"x","status":"error","atEpochMs":160000}'
        ].join('\n');
        const process = computeReconnectDelayStallProcess({
            port: 18980,
            window: WINDOW,
            events: [
                { kind: 'renewal-answered', atEpochMs: 19_004, sentAtEpochMs: 19_000, leaseExpiresAtEpochMs: 139_000 },
                { kind: 'renewal-answered', atEpochMs: 29_004, sentAtEpochMs: 29_000, leaseExpiresAtEpochMs: 149_000 },
                { kind: 'health-shutdown', atEpochMs: 40_000 }
            ],
            logText
        });

        expect(process.renewalAcross).toBeNull();
        expect(process.renewalAfter).toMatchObject({ sentAtEpochMs: 29_000, latencyMs: 4 });
        expect(process.healthShutdownAtEpochMs).toBe(40_000);
        expect(process.logErrors).toEqual([
            { label: 'postgres/pool', kind: 'pool-or-connection', phase: 'during', count: 2, firstAtEpochMs: 21_000 },
            {
                label: 'PostgresError: connection timeout',
                kind: 'timeout',
                phase: 'during',
                count: 1,
                firstAtEpochMs: 21_000
            },
            {
                label: 'app-inbox-phase/transaction',
                kind: 'app-inbox',
                phase: 'after',
                count: 1,
                firstAtEpochMs: 26_000
            },
            {
                label: 'RTC topology delivery heartbeat timed out. Keeping the confirmed lease until its deadline',
                kind: 'timeout',
                phase: 'after',
                count: 1,
                firstAtEpochMs: 26_000
            },
            {
                label: 'Presence expiry reconciliation failed: write CONNECTION_CLOSED',
                kind: 'pool-or-connection',
                phase: 'after',
                count: 1,
                firstAtEpochMs: 26_000
            }
        ]);
        expect(process.errorCountsByKind).toEqual({
            during: { ...NO_ERRORS, 'pool-or-connection': 2, timeout: 1 },
            after: { ...NO_ERRORS, 'app-inbox': 1, 'pool-or-connection': 1, timeout: 1 }
        });
    });
});
