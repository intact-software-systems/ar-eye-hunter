import { describe, expect, it } from 'vitest';

import { computeEdgeTrialStatedReceipts } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-stated-receipts.ts';
import { createTrialParticipant, createTrialRun, createTrialSend, TRIAL_SENT_AT_MS } from './edge-trial-run-fixture.ts';

const HAD_IT = [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 20, way: 'rtc' as const }];

describe('whom the receipts of a run name', () => {
    it.each([
        { name: 'right when both confirmed and both had it', confirmed: ['b', 'c'], outside: [], state: 'acknowledged', c: HAD_IT, expected: [0, 0, 0] },
        { name: 'wrong of one that never had it', confirmed: ['b', 'c'], outside: [], state: 'acknowledged', c: [], expected: [1, 0, 0] },
        { name: 'short of one the message was sent to', confirmed: ['b'], outside: [], state: 'acknowledged', c: HAD_IT, expected: [0, 1, 0] },
        { name: 'right of one outside the audience', confirmed: ['b'], outside: ['c'], state: 'acknowledged', c: [], expected: [0, 0, 0] },
        { name: 'wrong to end undelivered with nobody missing', confirmed: ['b'], outside: ['c'], state: 'expired', c: [], expected: [0, 0, 1] }
    ])('are $name', ({ confirmed, outside, state, c, expected }) => {
        const run = createTrialRun([
            createTrialParticipant('a', { sends: [createTrialSend({ receipt: { confirmed, unconfirmed: [], outside }, state })] }),
            createTrialParticipant('b', { receipts: HAD_IT }),
            createTrialParticipant('c', { receipts: c })
        ]);

        const stated = computeEdgeTrialStatedReceipts(run);
        expect([stated.confirmedWithoutIt, stated.acknowledgedNotNamingAll, stated.undeliveredWithNobodyMissing]).toEqual(expected);
    });

    it('count a message acknowledged for the others when its one missing recipient ended outside', () => {
        const send = createTrialSend({
            handedOver: { atMs: TRIAL_SENT_AT_MS + 8_000, reason: 'receipt-exhausted', unconfirmed: ['c'] },
            receipt: { confirmed: ['b'], unconfirmed: [], outside: ['c'] }
        });
        const run = createTrialRun([createTrialParticipant('a', { sends: [send] }), createTrialParticipant('b'), createTrialParticipant('c')]);

        expect(computeEdgeTrialStatedReceipts(run).acknowledgedByOutside).toBe(1);
    });
});
