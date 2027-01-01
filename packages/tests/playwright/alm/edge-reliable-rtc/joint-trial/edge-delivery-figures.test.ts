import { describe, expect, it } from 'vitest';

import type { EdgeTrialEdgeDelivery } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { computeAloneFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-alone-figures.ts';
import { computeJointTrialFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-joint-trial-figures.ts';
import type { EdgeTrialParticipant } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';
import {
    createTrialParticipant,
    createTrialRun,
    createTrialSend,
    TRIAL_SENT_AT_MS
} from '../edge-trial-run-fixture.ts';

const NOTHING: EdgeTrialEdgeDelivery = { todaysWayMsgIds: [], refusedCopies: [], movedEnds: [] };
const CIRCUIT_OPEN = '{"kind":"unroutable","reason":"circuit-open"}';
const NO_ROUTE = '{"kind":"unroutable","reason":"no-route"}';

function toCopy(afterMs: number) {
    return { frameId: `frame-${afterMs}`, keys: ['a-1'], toSessionId: 'b', atMs: TRIAL_SENT_AT_MS + afterMs, unsentBytes: 0 };
}

function toResend(afterMs: number, waitsOver: number) {
    return { key: 'a-1', atMs: TRIAL_SENT_AT_MS + afterMs, owed: ['b'], waitsOver };
}

function toRefused(afterMs: number, number: number, reason: string) {
    return { atMs: TRIAL_SENT_AT_MS + afterMs, msgId: 'message-a-1', number, reason };
}

/** One message of `a` to `b`, which got it after 400 ms. */
function toFigures(
    sender: Partial<EdgeTrialParticipant>,
    arm: 'edge-delivery' | 'edge-delivery-fallback' = 'edge-delivery',
    recipient: Partial<EdgeTrialParticipant> = {}
) {
    const run = createTrialRun([
        createTrialParticipant('a', { sends: [createTrialSend({ audience: ['b'] })], edgeDelivery: NOTHING, ...sender }),
        createTrialParticipant('b', {
            receipts: [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 400, way: 'rtc' }],
            edgeDelivery: NOTHING,
            ...recipient
        })
    ]);
    const ofArm = { ...run, input: { ...run.input, arm } };
    return { joint: computeJointTrialFigures(ofArm, undefined).figures, alone: computeAloneFigures(ofArm, undefined) };
}

describe('the load of edge delivery', () => {
    it('counts its copies and confirmations, those of a repair too, and nothing else the page sent', () => {
        const { joint, alone } = toFigures(
            {
                sentFrames: {
                    'al.edge.copy': { frames: 2, bytes: 1_400 },
                    'al.edge.copy.every-way': { frames: 1, bytes: 750 },
                    'al.control.receipt-request.v1': { frames: 1, bytes: 90 }
                }
            },
            'edge-delivery',
            {
                sentFrames: {
                    'al.edge.confirmation': { frames: 1, bytes: 500 },
                    'al.edge.confirmation.other-way': { frames: 1, bytes: 510 }
                }
            }
        );

        expect(joint.busiestPage).toMatchObject({ name: 'a', bytesPerMessage: 2_150 });
        expect(alone.rtcBytesPerDelivery).toBe(3_160);
    });
});

describe('the tries of edge delivery', () => {
    it('are told apart from the retries of a refused copy, with the last of them, and once each', () => {
        // The product states its resends as today's carrier does too.
        const settlements = [{
            atMs: TRIAL_SENT_AT_MS + 900,
            msgId: 'message-a-1',
            carrier: 'rtc',
            kind: 'attempt-settled',
            attemptId: 'x/ack-timeout%3A1%3Ay',
            outcome: 'sent'
        }] as const;
        const { joint } = toFigures({
            framesSent: [toCopy(100), toCopy(900), toCopy(2_300)],
            resends: [toResend(900, 1), toResend(2_050, 2), toResend(2_300, 2)],
            settlements
        });

        expect(joint.resends).toEqual({
            afterWait: 2,
            afterRefusal: 1,
            mostOfOneMessage: 2,
            latestAfterSendMs: 2_050,
            latestAfterFirstCopyMs: 1_950
        });
    });

    it('name the copies that the carrier refused by its words, and the ends that moved', () => {
        const edgeDelivery = {
            ...NOTHING,
            refusedCopies: [toRefused(0, 1, NO_ROUTE), toRefused(250, 2, NO_ROUTE), toRefused(500, 3, 'given-up')],
            movedEnds: [{ msgId: 'message-a-1', byMs: 3_000 }, { msgId: 'message-a-2', byMs: 4_000 }]
        };

        expect(toFigures({ edgeDelivery }).joint.edgeDelivery).toEqual({
            sentTodaysWay: 0,
            refusedFirstCopiesByReason: { [NO_ROUTE]: 1 },
            refusedLaterCopiesByReason: { [NO_ROUTE]: 1, 'given-up': 1 },
            movedEnds: 2,
            mostMovedByMs: 4_000
        });
    });

    it('tell a message that went today\'s way, and are not known of another arm', () => {
        expect(toFigures({ edgeDelivery: { ...NOTHING, todaysWayMsgIds: ['message-a-1'] } }).joint.edgeDelivery?.sentTodaysWay).toBe(1);
        expect(toFigures({ edgeDelivery: undefined }, 'edge-delivery', { edgeDelivery: undefined }).joint.edgeDelivery).toBeUndefined();
    });
});

describe('a first copy of edge delivery that found no way', () => {
    it('is counted as refused and as held until a later copy left, and the shares are told without it', () => {
        const { alone } = toFigures({
            edgeDelivery: { ...NOTHING, refusedCopies: [toRefused(0, 1, NO_ROUTE)] },
            resends: [toResend(250, 0)],
            framesSent: [toCopy(260)]
        });

        expect(alone.refusedFirstCopies).toEqual({ messages: 1, pairs: 1, arrived: 1, byRetryOfEnds: undefined });
        expect(alone.heldFirstCopies).toMatchObject({ messages: 1, arrived: 1, neverLeft: 0, held: [{ heldForMs: 260, firstCopyAfterMs: 260 }] });
        expect(alone.reach.firstCopyTaken?.pairs).toBe(0);
    });

    it('is none when a neighbour had taken it and another had not, nor when a later copy was refused', () => {
        const { alone } = toFigures({
            edgeDelivery: { ...NOTHING, refusedCopies: [toRefused(50, 1, 'given-up'), toRefused(900, 2, NO_ROUTE)] },
            resends: [toResend(300, 1)],
            framesSent: [toCopy(10)]
        });

        expect([alone.refusedFirstCopies?.messages, alone.heldFirstCopies.messages]).toEqual([0, 0]);
    });

    it('is none when it had a way and waited for its channel, which the other ways tell of none of theirs either', () => {
        const { alone, joint } = toFigures({
            edgeDelivery: { ...NOTHING, refusedCopies: [toRefused(200, 1, 'given-up')] },
            resends: [toResend(450, 0)],
            framesSent: [toCopy(460)]
        });

        expect([alone.refusedFirstCopies?.messages, alone.heldFirstCopies.messages, alone.reach.firstCopyTaken?.pairs]).toEqual([0, 0, 1]);
        expect(joint.edgeDelivery?.refusedFirstCopiesByReason).toEqual({ 'given-up': 1 });
    });

    it('went to the server at once where there is one, and is counted as the others\' is', () => {
        const handedOver = { atMs: TRIAL_SENT_AT_MS, reason: 'no-route', unconfirmed: [] };
        const { alone, joint } = toFigures({ sends: [createTrialSend({ audience: ['b'], handedOver })] }, 'edge-delivery-fallback');

        expect(alone.refusedFirstCopies?.messages).toBe(1);
        expect(joint.handOvers.refusedAtOnce.count).toBe(1);
    });
});

describe('the product\'s stop after too many refusals', () => {
    it('is told of edge delivery by copy, and voids a run only where the server could have taken over', () => {
        const refusals = { [CIRCUIT_OPEN]: 3 };

        expect(toFigures({ refusals }).alone.circuitOpenRefusals).toBe(3);
        expect(toFigures({ refusals }).joint.voidReasons).toEqual([]);
        expect(toFigures({ refusals }, 'edge-delivery-fallback').joint.voidReasons).toEqual([CIRCUIT_OPEN]);
    });
});
