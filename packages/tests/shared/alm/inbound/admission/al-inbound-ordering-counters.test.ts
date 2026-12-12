import { describe, expect, it } from 'vitest';

import {
    computeALInboundOrderingCounters,
    createALInboundOrderingCounters,
    type ALInboundOrderingCounters
} from '@shared/alm/inbound/admission/al-inbound-ordering-counters.ts';
import type {
    ALInboundOrderingSkipReason,
    ALInboundRuntimeDiagnosticsEvent
} from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';

type OrderingStatus = Extract<ALInboundRuntimeDiagnosticsEvent, { kind: 'ordering-position'; }>['status'];

const NONE: ALInboundOrderingCounters = { entered: 0, omitted: 0, witnessed: 0, beforeEntry: 0, skipped: 0 };

describe('ALInboundOrderingCounters', () => {
    it('starts at zero for every status and no skip', () => {
        expect(createALInboundOrderingCounters()).toEqual(NONE);
    });

    it.each<[OrderingStatus, keyof ALInboundOrderingCounters]>([
        ['entered', 'entered'],
        ['omitted', 'omitted'],
        ['witnessed', 'witnessed'],
        ['before-entry', 'beforeEntry']
    ])('counts a %s position under %s and leaves the other keys', (status, key) => {
        expect(computeALInboundOrderingCounters(NONE, toOrderingPosition(status))).toEqual({ ...NONE, [key]: 1 });
    });

    it('returns the counters it was given for an event that states no position', () => {
        const counters: ALInboundOrderingCounters = { entered: 2, omitted: 1, witnessed: 0, beforeEntry: 3, skipped: 0 };
        const event: ALInboundRuntimeDiagnosticsEvent = {
            kind: 'undecoded-rejection',
            carrier: 'rtc',
            fromPeerId: 'peer-a',
            rejection: 'malformed'
        };

        expect(computeALInboundOrderingCounters(counters, event)).toBe(counters);
    });

    // D1109: a lane asserts a cell that expects no skip skipped nothing; a skip names a run, so it counts sequences.
    it('counts the sequences a session skipped, whatever the reason, and leaves the position keys', () => {
        const counters = [
            toOrderingSkip(2, 2, 'gave-up'),
            toOrderingSkip(4, 6, 'held-message-expired'),
            toOrderingSkip(9, 9, 'held-message-replaced')
        ].reduce(computeALInboundOrderingCounters, createALInboundOrderingCounters());

        expect(counters).toEqual({ ...NONE, skipped: 5 });
    });

    // A refused copy keeps no dedup row, so each repeat arrival below the position states another before-entry (S4-i).
    it('counts events, not distinct copies: the same before-entry copy stated twice counts twice', () => {
        const repeat = toOrderingPosition('before-entry');

        const counters = [repeat, repeat].reduce(computeALInboundOrderingCounters, createALInboundOrderingCounters());

        expect(counters).toEqual({ ...NONE, beforeEntry: 2 });
    });
});

function toOrderingPosition(status: OrderingStatus): ALInboundRuntimeDiagnosticsEvent {
    return {
        kind: 'ordering-position',
        workerId: 'worker-1',
        trackKey: 'track-a',
        seq: 3,
        priorSeq: 2,
        status,
        carrier: 'ws',
        traceId: 'trace-1',
        corrId: 'corr-1'
    };
}

function toOrderingSkip(fromSeq: number, throughSeq: number, reason: ALInboundOrderingSkipReason): ALInboundRuntimeDiagnosticsEvent {
    return { kind: 'ordering-skip', workerId: 'worker-1', trackKey: 'track-a', fromSeq, throughSeq, reason, carrier: 'rtc' };
}
