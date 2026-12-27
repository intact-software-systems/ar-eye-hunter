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

        expect(computeEdgeTrialDropEnds(run)).toEqual([{
            kind,
            way: 'after-rtc',
            near: 'fading',
            neverGotIt: 1,
            neverGotItUncut: 0,
            askedAgain: false,
            senderCutAfterSend: false
        }]);
    });

    it('leave out a message still open, and hold one RTC alone delivered apart from every drop', () => {
        const sends = [createTrialSend({ state: 'transport-accepted' }), createTrialSend()];
        const run = createTrialRun([
            createTrialParticipant('a', { sends }),
            createTrialParticipant('b', { receipts: HAD_IT }),
            createTrialParticipant('c', { receipts: HAD_IT })
        ], { drops: [DROP] });

        expect(computeEdgeTrialDropEnds(run)).toEqual([
            { kind: 'acknowledged', way: 'rtc-alone', near: undefined, neverGotIt: 0, neverGotItUncut: 0, askedAgain: false, senderCutAfterSend: false }
        ]);
    });

    it('count apart a page that never got the message though its own connections held while the message lived', () => {
        const run = createTrialRun(
            [createTrialParticipant('a', { sends: [createTrialSend({ state: 'expired' })] }), createTrialParticipant('b'), createTrialParticipant('c')],
            { drops: [DROP, { ...DROP, name: 'b', fromMs: TRIAL_SENT_AT_MS + 30_001, untilMs: TRIAL_SENT_AT_MS + 43_000 }] }
        );

        expect(computeEdgeTrialDropEnds(run)).toMatchObject([{ neverGotIt: 2, neverGotItUncut: 1 }]);
    });

    it('tell a message RTC refused at once from one handed over after RTC', () => {
        const send = createTrialSend({ handedOver: { atMs: TRIAL_SENT_AT_MS, reason: 'no-route', unconfirmed: ['b'] } });
        const run = createTrialRun([createTrialParticipant('a', { sends: [send] }), createTrialParticipant('b', { receipts: HAD_IT })]);

        expect(computeEdgeTrialDropEnds(run)).toMatchObject([{ way: 'at-once' }]);
    });

    it('name one the server asked again though it had confirmed over RTC, and a sender cut off just after its send', () => {
        const send = createTrialSend({
            state: 'expired',
            receipt: { confirmed: ['c'], unconfirmed: ['b'], outside: [] },
            handedOver: { atMs: HANDED_OVER_AT_MS, reason: 'receipt-exhausted', unconfirmed: ['c'] }
        });
        const run = createTrialRun(
            [
                createTrialParticipant('a', { sends: [send] }),
                createTrialParticipant('b', { receipts: HAD_IT }),
                createTrialParticipant('c', { receipts: HAD_IT })
            ],
            { drops: [{ ...DROP, name: 'a', fromMs: TRIAL_SENT_AT_MS + 400 }] }
        );

        expect(computeEdgeTrialDropEnds(run)).toMatchObject([{ kind: 'undelivered', neverGotIt: 0, askedAgain: true, senderCutAfterSend: true }]);
    });
});
