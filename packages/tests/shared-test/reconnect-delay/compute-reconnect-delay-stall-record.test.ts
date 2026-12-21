import { describe, expect, it } from 'vitest';

import { computeReconnectDelayStallProcess } from '@shared-test/black-box-runner/reconnect-delay/compute-reconnect-delay-stall-record.ts';

const WINDOW = { pausedAtEpochMs: 20_000, unpausedAtEpochMs: 25_000, observedUntilEpochMs: 151_000 };

describe('computeReconnectDelayStallProcess', () => {
    it('picks the renewal answered before the stall, the one in flight across it, and the next', () => {
        const process = computeReconnectDelayStallProcess({
            port: 18981,
            window: WINDOW,
            events: [
                { kind: 'renewal-answered', atEpochMs: 10_004, sentAtEpochMs: 10_000, leaseExpiresAtEpochMs: 130_000 },
                { kind: 'renewal-answered', atEpochMs: 25_040, sentAtEpochMs: 20_500, leaseExpiresAtEpochMs: 140_500 },
                { kind: 'renewal-answered', atEpochMs: 30_503, sentAtEpochMs: 30_500, leaseExpiresAtEpochMs: 150_500 }
            ],
            logText: ''
        });

        expect(process).toEqual({
            port: 18981,
            renewalBefore: { sentAtEpochMs: 10_000, answeredAtEpochMs: 10_004, latencyMs: 4 },
            renewalAcross: { sentAtEpochMs: 20_500, answeredAtEpochMs: 25_040, latencyMs: 4_540 },
            renewalAfter: { sentAtEpochMs: 30_500, answeredAtEpochMs: 30_503, latencyMs: 3 },
            healthShutdownAtEpochMs: null,
            logErrors: []
        });
    });

    it('has no renewal across a stall none was sent in, and counts log errors from the pause on', () => {
        const logText = [
            '{"component":"app-inbox","operation":"attempt","status":"error","atEpochMs":19000}',
            '{"component":"postgres","operation":"pool","status":"error","atEpochMs":21000}',
            'PostgresError: connection timeout',
            '    at stack (file.ts:1:1)',
            '{"component":"postgres","operation":"pool","status":"error","atEpochMs":22000}',
            '{"component":"postgres","operation":"pool","status":"ok","atEpochMs":23000}',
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
            { label: 'postgres/pool', count: 2, firstAtEpochMs: 21_000 },
            { label: 'PostgresError: connection timeout', count: 1, firstAtEpochMs: 21_000 }
        ]);
    });
});
