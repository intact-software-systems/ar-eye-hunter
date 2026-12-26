import { describe, expect, it } from 'vitest';

import { computeEdgeTrialHandOvers } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-hand-overs.ts';
import { createTrialParticipant, createTrialRun, createTrialSend, TRIAL_SENT_AT_MS } from './edge-trial-run-fixture.ts';

const HANDED_OVER_AT_MS = TRIAL_SENT_AT_MS + 4_000;
const HAD_IT = [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 20, way: 'rtc' as const }];
const GOT_IT_LATER = [{ key: 'a-1', atMs: HANDED_OVER_AT_MS + 50, way: 'ws' as const }];
const NONE = { refusedByRtc: 0, afterRtc: 0, allHadIt: 0, onlyLeaverMissing: 0, unconfirmed: 0, unconfirmedHadIt: 0, unconfirmedLeft: 0 };

describe('the hand-overs of a run to the server', () => {
    it.each([
        {
            name: 'needless when everybody had it',
            reason: 'receipt-exhausted',
            c: { receipts: HAD_IT },
            expected: { afterRtc: 1, allHadIt: 1, unconfirmed: 1, unconfirmedHadIt: 1 }
        },
        { name: 'needed when one present got it later', reason: 'receipt-exhausted', c: { receipts: GOT_IT_LATER }, expected: { afterRtc: 1, unconfirmed: 1 } },
        {
            name: 'for a leaver when the one without it had left',
            reason: 'receipt-exhausted',
            c: { leftAtMs: HANDED_OVER_AT_MS - 1_000 },
            expected: { afterRtc: 1, onlyLeaverMissing: 1, unconfirmed: 1, unconfirmedLeft: 1 }
        },
        { name: 'a refusal when RTC never took it', reason: 'no-route', c: { receipts: GOT_IT_LATER }, expected: { refusedByRtc: 1 } }
    ])('are $name', ({ reason, c, expected }) => {
        const run = createTrialRun([
            createTrialParticipant('a', { sends: [createTrialSend({ handedOver: { atMs: HANDED_OVER_AT_MS, reason, unconfirmed: ['c'] } })] }),
            createTrialParticipant('b', { receipts: HAD_IT }),
            createTrialParticipant('c', c)
        ]);

        expect(computeEdgeTrialHandOvers(run)).toEqual({ ...NONE, ...expected });
    });

    it('leave out a message RTC alone carried', () => {
        expect(computeEdgeTrialHandOvers(createTrialRun([createTrialParticipant('a', { sends: [createTrialSend()] })]))).toEqual(NONE);
    });
});
