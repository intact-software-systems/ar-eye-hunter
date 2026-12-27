import { describe, expect, it } from 'vitest';

import { computeEdgeTrialLeaves, resolveEdgeTrialLeaving } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-leaves.ts';
import { createTrialParticipant, createTrialRun, createTrialSend, TRIAL_SENT_AT_MS } from './edge-trial-run-fixture.ts';

const NONE = { messages: 0, handedOver: 0, missed: 0, laterThan3s: 0, toldUndelivered: 0, toldAcknowledged: 0 };

describe('the messages sent near a leave', () => {
    it('count under the kind of the leave nearest to their send', () => {
        const run = createTrialRun([
            createTrialParticipant('a', {
                sends: [
                    createTrialSend({
                        state: 'expired',
                        endedAtMs: TRIAL_SENT_AT_MS + 30_000,
                        handedOver: { atMs: TRIAL_SENT_AT_MS + 8_000, reason: 'receipt-exhausted', unconfirmed: ['c'] }
                    }),
                    createTrialSend({ key: 'a-2', atMs: TRIAL_SENT_AT_MS + 11_000 })
                ]
            }),
            createTrialParticipant('b', {
                receipts: [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 4_000, way: 'rtc' }]
            }),
            createTrialParticipant('c', {
                leftAtMs: TRIAL_SENT_AT_MS + 1_000,
                leftBy: 'closed-tab',
                receipts: [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 20, way: 'rtc' }]
            }),
            createTrialParticipant('d', { leftAtMs: TRIAL_SENT_AT_MS + 14_000, leftBy: 'crashed' })
        ]);

        expect(computeEdgeTrialLeaves(run)).toEqual({
            'closed-tab': { ...NONE, messages: 1, handedOver: 1, laterThan3s: 1, toldUndelivered: 1 },
            crashed: { ...NONE, messages: 1, missed: 1, toldAcknowledged: 1 }
        });
    });

    it('count nowhere when nobody left near them', () => {
        const sender = createTrialParticipant('a', { sends: [createTrialSend()] });

        expect(computeEdgeTrialLeaves(createTrialRun([sender]))).toEqual({ 'closed-tab': NONE, crashed: NONE });
    });
});

describe('the way a page leaves', () => {
    it('is by turns a closed tab and a crash, beginning with the other one in the next round', () => {
        const toLeavings = (seed: number) => [0, 1, 2, 3].map((leaveCount) => resolveEdgeTrialLeaving({ leavesAs: 'tab-and-crash', seed, leaveCount }));

        expect(toLeavings(1_810)).toEqual(['closed-tab', 'crashed', 'closed-tab', 'crashed']);
        expect(toLeavings(1_811)).toEqual(['crashed', 'closed-tab', 'crashed', 'closed-tab']);
    });

    it('is a closed browser context where the run does not ask for these', () => {
        expect(resolveEdgeTrialLeaving({ leavesAs: 'closed-context', seed: 1, leaveCount: 0 })).toBe('closed-context');
    });
});
