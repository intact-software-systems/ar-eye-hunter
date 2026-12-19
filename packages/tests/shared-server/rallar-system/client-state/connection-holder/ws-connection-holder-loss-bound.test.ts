import { describe, expect, it } from 'vitest';

import {
    computeWsConnectionHolderLossBoundMs,
    validateWsConnectionHolderRetirement
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-loss-bound.ts';

describe('WebSocket connection holder loss detection', () => {
    it('follows the selected lease with one lapse margin and one polling interval', () => {
        expect(computeWsConnectionHolderLossBoundMs(120_000)).toBe(126_000);
        expect(computeWsConnectionHolderLossBoundMs(30_000)).toBe(36_000);
    });

    it('keeps the stream past the last possible late connect', () => {
        expect(validateWsConnectionHolderRetirement({
            streamRetireAfterLapseMs: 60_000,
            reservationLeaseMs: 60_000
        })).toEqual([{
            code: 'ws-connection-holder-stream-retirement-within-reservation-lease',
            message: 'A lapsed stream retired 60000 ms after its lapse must wait longer than the 60000 ms reservation lease'
        }]);
        expect(validateWsConnectionHolderRetirement({
            streamRetireAfterLapseMs: 60_001,
            reservationLeaseMs: 60_000
        })).toEqual([]);
    });
});
