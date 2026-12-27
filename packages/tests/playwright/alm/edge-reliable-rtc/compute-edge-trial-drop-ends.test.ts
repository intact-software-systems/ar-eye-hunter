import { describe, expect, it } from 'vitest';

import { computeEdgeTrialDropEnds } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-drop-ends.ts';
import { createTrialParticipant, createTrialRun, createTrialSend, TRIAL_SENT_AT_MS } from './edge-trial-run-fixture.ts';

const HANDED_OVER_AT_MS = TRIAL_SENT_AT_MS + 8_000;
const HAD_IT = [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 20, way: 'rtc' as const }];
const DROP = { name: 'c', kind: 'fading' as const, fromMs: TRIAL_SENT_AT_MS - 500, socketFromMs: HANDED_OVER_AT_MS, untilMs: HANDED_OVER_AT_MS + 4_000 };

describe('the ends of a run whose pages drop out and come back', () => {
    it.each([
        { state: 'expired', receipt: { confirmed: ['b'], unconfirmed: [], outside: ['c'] }, kind: 'undelivered-outside' },
        { state: 'acknowledged', receipt: { confirmed: ['b'], unconfirmed: [], outside: ['c'] }, kind: 'acknowledged-outside' },
        { state: 'expired', receipt: { confirmed: ['b'], unconfirmed: ['c'], outside: [] }, kind: 'undelivered' }
    ])('are $kind for one told $state with receipt $receipt, near the drop of the page that never got it', ({ state, receipt, kind }) => {
        const send = createTrialSend({ state, receipt, handedOver: { atMs: HANDED_OVER_AT_MS, reason: 'receipt-exhausted', unconfirmed: ['c'] } });
        const run = createTrialRun(
            [createTrialParticipant('a', { sends: [send] }), createTrialParticipant('b', { receipts: HAD_IT }), createTrialParticipant('c')],
            { drops: [DROP] }
        );

        expect(computeEdgeTrialDropEnds(run)).toEqual([{ kind, handedOverAfterRtc: true, near: 'fading', neverGotIt: 1 }]);
    });

    it('leave out a message still open, and hold one RTC alone delivered apart from every drop', () => {
        const sends = [createTrialSend({ state: 'transport-accepted' }), createTrialSend()];
        const run = createTrialRun([
            createTrialParticipant('a', { sends }),
            createTrialParticipant('b', { receipts: HAD_IT }),
            createTrialParticipant('c', { receipts: HAD_IT })
        ], { drops: [DROP] });

        expect(computeEdgeTrialDropEnds(run)).toEqual([{ kind: 'acknowledged', handedOverAfterRtc: false, near: undefined, neverGotIt: 0 }]);
    });
});
