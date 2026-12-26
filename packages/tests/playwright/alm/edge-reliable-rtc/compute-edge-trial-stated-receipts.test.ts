import { describe, expect, it } from 'vitest';

import { computeEdgeTrialStatedReceipts } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-stated-receipts.ts';
import { createTrialParticipant, createTrialRun, createTrialSend, TRIAL_SENT_AT_MS } from './edge-trial-run-fixture.ts';

const HAD_IT = [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 20, way: 'rtc' as const }];

describe('whom the receipts of a run name', () => {
    it.each([
        { name: 'right when both confirmed and both had it', confirmed: ['b', 'c'], c: { receipts: HAD_IT }, expected: [0, 0] },
        { name: 'wrong of one that never had it', confirmed: ['b', 'c'], c: {}, expected: [1, 0] },
        { name: 'short of one the message was sent to', confirmed: ['b'], c: { receipts: HAD_IT }, expected: [0, 1] }
    ])('are $name', ({ confirmed, c, expected }) => {
        const run = createTrialRun([
            createTrialParticipant('a', { sends: [createTrialSend({ receipt: { confirmed, unconfirmed: [] } })] }),
            createTrialParticipant('b', { receipts: HAD_IT }),
            createTrialParticipant('c', c)
        ]);

        const { confirmedWithoutIt, acknowledgedNotNamingAll } = computeEdgeTrialStatedReceipts(run);
        expect([confirmedWithoutIt, acknowledgedNotNamingAll]).toEqual(expected);
    });
});
