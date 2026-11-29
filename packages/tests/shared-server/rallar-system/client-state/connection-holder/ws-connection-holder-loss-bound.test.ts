import { describe, expect, it } from 'vitest';

import {
    validateWsConnectionHolderLossBound,
    type WsConnectionHolderLossBoundInputDto
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-loss-bound.ts';

const SHIPPED: WsConnectionHolderLossBoundInputDto = {
    holderLeaseMs: 30_000,
    lapseMarginMs: 1_000,
    pollIntervalMs: 5_000,
    streamRetireAfterLapseMs: 120_000,
    reservationLeaseMs: 60_000
};

describe('the loss bound and retirement floor of a WebSocket connection holder', () => {
    it('hold for a 30 s lease, a 1 s lapse margin and a 5 s poll, with a floor above the reservation lease', () => {
        expect(validateWsConnectionHolderLossBound(SHIPPED)).toEqual([]);
    });

    it('hold while lease, margin and poll sum to the 90 s bound exactly', () => {
        expect(validateWsConnectionHolderLossBound({ ...SHIPPED, holderLeaseMs: 84_000 })).toEqual([]);
    });

    it('fail when lease, margin and poll sum past the 90 s bound by one millisecond', () => {
        expect(validateWsConnectionHolderLossBound({ ...SHIPPED, holderLeaseMs: 84_001 })).toEqual([{
            code: 'ws-connection-holder-loss-bound-exceeded',
            message:
                'A survivor finds a lost server and enqueues its sockets\' closes up to 90001 ms after it is lost (lease 84001 ms + lapse margin 1000 ms + poll 5000 ms), past the 90000 ms bound'
        }]);
    });

    it('fail for a lease of the bound itself', () => {
        expect(
            validateWsConnectionHolderLossBound({ ...SHIPPED, holderLeaseMs: 90_000 }).map((issue) => issue.code)
        ).toEqual(['ws-connection-holder-loss-bound-exceeded']);
    });

    it('fail when the retirement floor equals the reservation lease, and hold just above it', () => {
        expect(validateWsConnectionHolderLossBound({ ...SHIPPED, streamRetireAfterLapseMs: 60_000 })).toEqual([{
            code: 'ws-connection-holder-stream-retirement-within-reservation-lease',
            message: 'A lapsed stream retired 60000 ms after its lapse must wait longer than the 60000 ms reservation lease'
        }]);
        expect(validateWsConnectionHolderLossBound({ ...SHIPPED, streamRetireAfterLapseMs: 60_001 })).toEqual([]);
    });

    it('report both issues together', () => {
        expect(
            validateWsConnectionHolderLossBound({ ...SHIPPED, holderLeaseMs: 85_000, reservationLeaseMs: 120_000 })
                .map((issue) => issue.code)
        ).toEqual([
            'ws-connection-holder-loss-bound-exceeded',
            'ws-connection-holder-stream-retirement-within-reservation-lease'
        ]);
    });
});
