import type { ALAckMode } from '@shared/al-contracts/al-contract.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import {
    AL_DELIVERY_ADMITTED_STATES,
    AL_DELIVERY_STATES,
    createInitialALDeliveryLifecycle,
    hasALDeliveryDurableWork,
    isALDeliveryTerminal,
    isALDeliveryTerminalState,
    type ALDeliveryAdmissionVerdict,
    type ALDeliveryAttemptOutcome,
    type ALDeliveryLifecycle,
    type ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    computeALDeliveryDeadline,
    computeALDeliveryLifecycle,
    computeALDeliveryUnobservable
} from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

const MSG_ID = 'msg-1';
const SUBMITTED_AT_MS = 1_000;
const AT_MS = 2_000;
const EXPIRES_AT_MS = 9_000;
const AL_ACK_MODES = ['none', 'receiver'] as const;

describe.each(AL_ACK_MODES)('computeALDeliveryLifecycle transition table (ackMode=%s)', (ackMode) => {
    describe('admission settlement', () => {
        it.each([
            { queuedAttempts: 0, expectedState: 'accepted' as const },
            { queuedAttempts: 4, expectedState: 'queued' as const }
        ])('admitted verdict moves to $expectedState when queuedAttempts=$queuedAttempts', ({ queuedAttempts, expectedState }) => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAdmissionSettlement(previous, { kind: 'admitted', durable: true, queuedAttempts })
            );

            expect(next.state).toBe(expectedState);
            expect(next.evidence.admittedAtMs).toBe(AT_MS);
            expectSameIdentity(next, previous);
        });

        it.each([true, false])('admitted verdict records durable=%s', (durable) => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAdmissionSettlement(previous, { kind: 'admitted', durable, queuedAttempts: 1 })
            );

            expect(next.evidence.admittedDurable).toBe(durable);
        });

        it.each([{}])('duplicate verdict states no durability of its own', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(previous, toAdmissionSettlement(previous, { kind: 'duplicate' }));

            expect(next.evidence.admittedDurable).toBeUndefined();
        });

        it.each([{}])('duplicate verdict moves to accepted and records admittedAtMs', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(previous, toAdmissionSettlement(previous, { kind: 'duplicate' }));

            expect(next.state).toBe('accepted');
            expect(next.evidence.admittedAtMs).toBe(AT_MS);
            expectSameIdentity(next, previous);
        });

        it.each([{}])('pending verdict leaves a freshly submitted lifecycle unchanged', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(previous, toAdmissionSettlement(previous, { kind: 'pending' }));

            expect(next.state).toBe('submitted');
            expect(next.evidence).toEqual(previous.evidence);
        });

        it.each([{}])('deferred verdict moves to pending-authority without setting a reason', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAdmissionSettlement(previous, { kind: 'deferred', reason: 'not-yet-in-sync', detail: 'catching up' })
            );

            expect(next.state).toBe('pending-authority');
            expect(next.evidence.reason).toBeUndefined();
        });

        it.each([{}])('refused verdict moves to rejected and records the detail as the reason', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAdmissionSettlement(previous, {
                    kind: 'refused',
                    reason: 'unauthorized',
                    detail: 'sender is not a group member'
                })
            );

            expect(next.state).toBe('rejected');
            expect(next.evidence.reason).toBe('sender is not a group member');
        });

        it.each([{}])('unroutable verdict leaves the state unchanged and appends a synthetic attempt row', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAdmissionSettlement(previous, { kind: 'unroutable', reason: 'no-route', detail: 'no rtc peers' })
            );

            expect(next.state).toBe('submitted');
            expect(next.evidence.attempts).toEqual([
                {
                    attemptId: `admission:rtc:${AT_MS}`,
                    carrier: 'rtc',
                    startedAtMs: AT_MS,
                    settledAtMs: AT_MS,
                    outcome: 'unroutable',
                    submissionAttempted: false,
                    detail: 'no rtc peers',
                    unroutableReason: 'no-route'
                }
            ]);
        });

        it.each([
            { reason: 'rate-limited' as const },
            { reason: 'circuit-open' as const },
            { reason: 'no-route' as const }
        ])('unroutable verdict records its $reason reason on the admission attempt', ({ reason }) => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAdmissionSettlement(previous, { kind: 'unroutable', reason, detail: `${reason}-detail` })
            );

            expect(next.evidence.attempts.map((attempt) => attempt.unroutableReason)).toEqual([reason]);
        });

        it.each([{}])('a carrier attempt states no unroutable reason of its own', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(previous, {
                kind: 'attempt-started',
                msgId: previous.msgId,
                carrier: 'rtc',
                atMs: AT_MS,
                attemptId: 'attempt-1',
                traceId: 'trace-compute-al-delivery-lifecycle'
            });

            expect(next.evidence.attempts.map((attempt) => attempt.unroutableReason)).toEqual([undefined]);
        });

        it.each([
            { kind: 'superseded' as const },
            { kind: 'expired' as const },
            { kind: 'failed' as const }
        ])('$kind verdict moves the lifecycle to $kind and records the reason', ({ kind }) => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAdmissionSettlement(previous, { kind, detail: `${kind}-detail` })
            );

            expect(next.state).toBe(kind);
            expect(next.evidence.reason).toBe(`${kind}-detail`);
        });

        it.each([
            'disposed' as const,
            'repair-exhausted' as const,
            'pending-terminated' as const,
            'planner-drop' as const
        ])('skipped verdict (%s) moves the lifecycle to failed and records the reason', (reason) => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAdmissionSettlement(previous, { kind: 'skipped', reason, detail: 'owner disposed before admitting' })
            );

            expect(next.state).toBe('failed');
            expect(next.evidence.reason).toBe('owner disposed before admitting');
        });
    });

    describe('attempts-exhausted settlement', () => {
        it.each([{}])('moves the lifecycle to failed and records the reason', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(previous, {
                kind: 'attempts-exhausted',
                msgId: previous.msgId,
                carrier: 'ws',
                atMs: AT_MS,
                reason: 'no-route',
                detail: 'no carrier left to try',
                traceId: 'trace-compute-al-delivery-lifecycle'
            });

            expect(next.state).toBe('failed');
            expect(next.evidence.reason).toBe('no carrier left to try');
            expect(next.evidence.failure).toEqual({ kind: 'unroutable', reason: 'no-route' });
        });
    });

    describe('attempt-started settlement', () => {
        it.each([{}])('leaves the state unchanged and appends an open attempt row', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(previous, toAttemptStartedSettlement('attempt-1'));

            expect(next.state).toBe('submitted');
            expect(next.evidence.attempts).toEqual([
                {
                    attemptId: 'attempt-1',
                    carrier: 'rtc',
                    startedAtMs: AT_MS,
                    settledAtMs: undefined,
                    outcome: undefined,
                    submissionAttempted: false,
                    detail: undefined
                }
            ]);
        });

        it.each([{}])('leaves an existing attempt row alone when the attemptId already exists', () => {
            const opened = computeALDeliveryLifecycle(createLifecycle(ackMode), toAttemptStartedSettlement('attempt-1'));
            const next = computeALDeliveryLifecycle(opened, {
                kind: 'attempt-started',
                msgId: opened.msgId,
                carrier: 'rtc',
                atMs: AT_MS + 500,
                attemptId: 'attempt-1',
                traceId: 'trace-compute-al-delivery-lifecycle'
            });

            expect(next.evidence.attempts).toBe(opened.evidence.attempts);
        });
    });

    describe('attempt-settled settlement', () => {
        it.each([true, false])(
            'sent outcome moves to transport-accepted and settles the row (submissionAttempted=%s)',
            (submissionAttempted) => {
                const opened = computeALDeliveryLifecycle(createLifecycle(ackMode), toAttemptStartedSettlement('attempt-1'));
                const next = computeALDeliveryLifecycle(
                    opened,
                    toAttemptSettledSettlement({
                        attemptId: 'attempt-1',
                        outcome: 'sent',
                        submissionAttempted,
                        willRetry: false,
                        detail: undefined
                    })
                );

                expect(next.state).toBe('transport-accepted');
                expect(next.evidence.attempts).toEqual([
                    {
                        attemptId: 'attempt-1',
                        carrier: 'rtc',
                        startedAtMs: AT_MS,
                        settledAtMs: AT_MS,
                        outcome: 'sent',
                        submissionAttempted,
                        detail: undefined
                    }
                ]);
            }
        );

        it.each(['not-ready', 'failed', 'no-targets', 'cancelled'] as const)(
            '%s outcome with willRetry=true leaves the state unchanged and settles the row',
            (outcome) => {
                const opened = computeALDeliveryLifecycle(createLifecycle(ackMode), toAttemptStartedSettlement('attempt-1'));
                const next = computeALDeliveryLifecycle(
                    opened,
                    toAttemptSettledSettlement({
                        attemptId: 'attempt-1',
                        outcome,
                        submissionAttempted: true,
                        willRetry: true,
                        detail: `${outcome}-detail`
                    })
                );

                expect(next.state).toBe('submitted');
                expect(next.evidence.attempts[0]).toMatchObject({ outcome, settledAtMs: AT_MS });
            }
        );

        it.each(['failed', 'no-targets'] as const)(
            '%s outcome with willRetry=false moves the lifecycle to failed',
            (outcome) => {
                const opened = computeALDeliveryLifecycle(createLifecycle(ackMode), toAttemptStartedSettlement('attempt-1'));
                const next = computeALDeliveryLifecycle(
                    opened,
                    toAttemptSettledSettlement({
                        attemptId: 'attempt-1',
                        outcome,
                        submissionAttempted: true,
                        willRetry: false,
                        detail: `${outcome}-final`
                    })
                );

                expect(next.state).toBe('failed');
                expect(next.evidence.reason).toBe(`${outcome}-final`);
            }
        );

        it.each([{}])('cancelled outcome with willRetry=false leaves the state unchanged and settles the row', () => {
            const opened = computeALDeliveryLifecycle(createLifecycle(ackMode), toAttemptStartedSettlement('attempt-1'));
            const next = computeALDeliveryLifecycle(
                opened,
                toAttemptSettledSettlement({
                    attemptId: 'attempt-1',
                    outcome: 'cancelled',
                    submissionAttempted: true,
                    willRetry: false,
                    detail: 'disposed before sending'
                })
            );

            expect(next.state).toBe('submitted');
            expect(next.evidence.attempts[0]).toMatchObject({ outcome: 'cancelled', settledAtMs: AT_MS });
        });

        it.each(['expired', 'superseded'] as const)(
            '%s outcome moves the lifecycle there regardless of willRetry',
            (outcome) => {
                const opened = computeALDeliveryLifecycle(createLifecycle(ackMode), toAttemptStartedSettlement('attempt-1'));
                const next = computeALDeliveryLifecycle(
                    opened,
                    toAttemptSettledSettlement({
                        attemptId: 'attempt-1',
                        outcome,
                        submissionAttempted: true,
                        willRetry: false,
                        detail: `${outcome}-detail`
                    })
                );

                expect(next.state).toBe(outcome);
                expect(next.evidence.reason).toBe(`${outcome}-detail`);
            }
        );

        it.each([{}])('settling an unknown attemptId appends a row using the settlement time as startedAtMs', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(
                previous,
                toAttemptSettledSettlement({
                    attemptId: 'attempt-unknown',
                    outcome: 'not-ready',
                    submissionAttempted: false,
                    willRetry: true,
                    detail: undefined
                })
            );

            expect(next.evidence.attempts).toEqual([
                {
                    attemptId: 'attempt-unknown',
                    carrier: 'rtc',
                    startedAtMs: AT_MS,
                    settledAtMs: AT_MS,
                    outcome: 'not-ready',
                    submissionAttempted: false,
                    detail: undefined
                }
            ]);
        });
    });

    describe('acknowledgement settlement', () => {
        it.each([true, false])('replaces the hop lists and moves to acknowledged only when complete=%s', (complete) => {
            const opened = createLifecycle(ackMode);
            const admitted = computeALDeliveryLifecycle(opened, toAdmissionSettlement(opened, { kind: 'duplicate' }));
            const next = computeALDeliveryLifecycle(admitted, {
                kind: 'acknowledgement',
                msgId: admitted.msgId,
                carrier: 'rtc',
                atMs: AT_MS,
                mode: 'hop',
                confirmedHopPeerIds: ['peer-1'],
                unconfirmedHopPeerIds: ['peer-2'],
                expectedRecipientPeerIds: ['peer-1', 'peer-2'],
                confirmedRecipientPeerIds: ['peer-1'],
                unconfirmedRecipientPeerIds: ['peer-2'],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete,
                traceId: 'trace-compute-al-delivery-lifecycle'
            });

            expect(next.state).toBe(complete ? 'acknowledged' : admitted.state);
            expect(next.evidence.confirmedHopPeerIds).toEqual(['peer-1']);
            expect(next.evidence.unconfirmedHopPeerIds).toEqual(['peer-2']);
        });
    });

    describe('expired settlement', () => {
        it.each([{}])('moves the lifecycle to expired and records the reason', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(previous, {
                kind: 'expired',
                msgId: previous.msgId,
                carrier: 'rtc',
                atMs: AT_MS,
                detail: 'deadline passed',
                traceId: 'trace-compute-al-delivery-lifecycle'
            });

            expect(next.state).toBe('expired');
            expect(next.evidence.reason).toBe('deadline passed');
        });
    });

    describe('superseded settlement', () => {
        it.each([{}])('moves a queued lifecycle to superseded with the detail as its reason', () => {
            const queued = toQueuedLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(queued, toSupersededSettlement());

            expect(queued.state).toBe('queued');
            expect(next.state).toBe('superseded');
            expect(next.evidence.reason).toBe('A newer message replaced this one.');
            expect(next.lateSettlementCount).toBe(0);
        });

        it.each([{}])('only adds evidence for a later superseded attempt on a superseded lifecycle', () => {
            const superseded = computeALDeliveryLifecycle(toQueuedLifecycle(ackMode), toSupersededSettlement());
            const next = computeALDeliveryLifecycle(
                superseded,
                toAttemptSettledSettlement({
                    attemptId: 'attempt-1',
                    outcome: 'superseded',
                    submissionAttempted: false,
                    willRetry: false,
                    detail: 'A newer message superseded this attempt.'
                })
            );

            expect(next.state).toBe('superseded');
            expect(next.evidence.reason).toBe('A newer message replaced this one.');
            expect(next.evidence.attempts).toEqual([
                expect.objectContaining({ attemptId: 'attempt-1', outcome: 'superseded' })
            ]);
            expect(next.lateSettlementCount).toBe(1);
        });

        it.each([{}])('keeps an acknowledged lifecycle acknowledged', () => {
            const acknowledged = computeALDeliveryLifecycle(toQueuedLifecycle(ackMode), {
                kind: 'acknowledgement',
                msgId: MSG_ID,
                carrier: 'rtc',
                atMs: AT_MS,
                mode: 'hop',
                confirmedHopPeerIds: ['peer-1'],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: ['peer-1'],
                confirmedRecipientPeerIds: ['peer-1'],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete: true,
                traceId: 'trace-compute-al-delivery-lifecycle'
            });
            const next = computeALDeliveryLifecycle(acknowledged, toSupersededSettlement());

            expect(acknowledged.state).toBe('acknowledged');
            expect(next.state).toBe('acknowledged');
            expect(next.evidence.reason).toBeUndefined();
            expect(next.lateSettlementCount).toBe(1);
        });
    });

    describe('cancelled settlement', () => {
        it.each([{}])('moves the lifecycle to cancelled with a fixed reason', () => {
            const previous = createLifecycle(ackMode);
            const next = computeALDeliveryLifecycle(previous, {
                kind: 'cancelled',
                msgId: previous.msgId,
                carrier: 'rtc',
                atMs: AT_MS,
                traceId: 'trace-compute-al-delivery-lifecycle'
            });

            expect(next.state).toBe('cancelled');
            expect(next.evidence.reason).toBe('Cancelled by the sender.');
        });
    });
});

describe('pending verdict against an already pending-authority lifecycle', () => {
    it('keeps the lifecycle at pending-authority', () => {
        const opened = createLifecycle('receiver');
        const deferred = computeALDeliveryLifecycle(
            opened,
            toAdmissionSettlement(opened, { kind: 'deferred', reason: 'not-yet-in-sync', detail: 'catching up' })
        );
        expect(deferred.state).toBe('pending-authority');

        const next = computeALDeliveryLifecycle(deferred, toAdmissionSettlement(deferred, { kind: 'pending' }));

        expect(next.state).toBe('pending-authority');
    });
});

describe('terminal guard', () => {
    it('keeps a terminal lifecycle unchanged while counting a late settlement and still appending the attempt row', () => {
        const cancelled = computeALDeliveryLifecycle(createLifecycle('receiver'), {
            kind: 'cancelled',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            traceId: 'trace-compute-al-delivery-lifecycle'
        });
        expect(isALDeliveryTerminal(cancelled)).toBe(true);

        const next = computeALDeliveryLifecycle(
            cancelled,
            toAttemptSettledSettlement({
                attemptId: 'late-attempt',
                outcome: 'sent',
                submissionAttempted: true,
                willRetry: false,
                detail: undefined
            })
        );

        expect(next.state).toBe('cancelled');
        expect(next.lateSettlementCount).toBe(1);
        expect(next.evidence.attempts).toEqual([
            {
                attemptId: 'late-attempt',
                carrier: 'rtc',
                startedAtMs: AT_MS,
                settledAtMs: AT_MS,
                outcome: 'sent',
                submissionAttempted: true,
                detail: undefined
            }
        ]);
    });

    it('keeps a terminal lifecycle unchanged on a late acknowledgement while replacing the hop lists', () => {
        const cancelled = computeALDeliveryLifecycle(createLifecycle('receiver'), {
            kind: 'cancelled',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            traceId: 'trace-compute-al-delivery-lifecycle'
        });
        expect(isALDeliveryTerminal(cancelled)).toBe(true);

        const next = computeALDeliveryLifecycle(cancelled, {
            kind: 'acknowledgement',
            msgId: cancelled.msgId,
            carrier: 'rtc',
            atMs: AT_MS + 1,
            mode: 'hop',
            confirmedHopPeerIds: ['peer-1'],
            unconfirmedHopPeerIds: ['peer-2'],
            expectedRecipientPeerIds: ['peer-1', 'peer-2'],
            confirmedRecipientPeerIds: ['peer-1'],
            unconfirmedRecipientPeerIds: ['peer-2'],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true,
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        expect(next.state).toBe('cancelled');
        expect(next.lateSettlementCount).toBe(1);
        expect(next.evidence.confirmedHopPeerIds).toEqual(['peer-1']);
        expect(next.evidence.unconfirmedHopPeerIds).toEqual(['peer-2']);
    });

    it('only increments lateSettlementCount for a settlement kind other than attempt-settled or acknowledgement', () => {
        const cancelled = computeALDeliveryLifecycle(createLifecycle('receiver'), {
            kind: 'cancelled',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        const next = computeALDeliveryLifecycle(cancelled, {
            kind: 'expired',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS + 1,
            detail: 'ignored',
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        expect(next).toEqual({ ...cancelled, lateSettlementCount: 1 });
    });
});

describe('logical recipient evidence', () => {
    it('reads a receiver receipt with two of three recipients confirmed as two confirmed and one unconfirmed, not acknowledged', () => {
        const next = computeALDeliveryLifecycle(toQueuedLifecycle('receiver'), toReceiverReceipt(['b', 'c'], false));

        expect(next.state).toBe('queued');
        expect(next.evidence).toMatchObject({
            receiptMode: 'receiver',
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c'],
            unconfirmedRecipientPeerIds: ['d']
        });
        expect(next.evidence.confirmedRecipientPeerIds).toHaveLength(2);
        expect(next.evidence.unconfirmedRecipientPeerIds).toHaveLength(1);
    });

    it('reads acknowledged under receiver only when every expected recipient is confirmed', () => {
        const complete = computeALDeliveryLifecycle(toQueuedLifecycle('receiver'), toReceiverReceipt(['b', 'c', 'd'], true));
        // A settlement that claims completion while a recipient is still unconfirmed is not logical completion.
        const claimed = computeALDeliveryLifecycle(toQueuedLifecycle('receiver'), toReceiverReceipt(['b', 'c'], true));

        expect(complete.state).toBe('acknowledged');
        expect(claimed.state).toBe('queued');
    });

    it('reads acknowledged under leader only when its one expected leader confirmed, a hop completion confirming nothing', () => {
        const leaderReceipt = (confirmed: readonly string[]) => ({
            ...toReceiverReceipt([], true),
            mode: 'leader' as const,
            confirmedHopPeerIds: ['b'],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['d'],
            confirmedRecipientPeerIds: confirmed,
            unconfirmedRecipientPeerIds: ['d'].filter((peerId) => !confirmed.includes(peerId))
        });

        const confirmed = computeALDeliveryLifecycle(toQueuedLifecycle('group-leader'), leaderReceipt(['d']));
        const hopOnly = computeALDeliveryLifecycle(toQueuedLifecycle('group-leader'), leaderReceipt([]));

        expect(confirmed.state).toBe('acknowledged');
        expect(confirmed.evidence).toMatchObject({
            receiptMode: 'leader',
            expectedRecipientPeerIds: ['d'],
            confirmedRecipientPeerIds: ['d'],
            confirmedHopPeerIds: ['b']
        });
        expect(hopOnly.state).toBe('queued');
    });

    it('ends a send its carrier refused for no leader rejected with the typed failure', () => {
        const previous = createLifecycle('group-leader');
        const next = computeALDeliveryLifecycle(
            previous,
            toAdmissionSettlement(previous, { kind: 'refused', reason: 'no-leader', detail: 'no-leader' }, 'none')
        );

        expect(next.state).toBe('rejected');
        expect(next.evidence.failure).toEqual({ kind: 'refused', reason: 'no-leader' });
    });

    it('reads an empty receiver audience as acknowledged by all of its zero recipients', () => {
        const next = computeALDeliveryLifecycle(toQueuedLifecycle('receiver'), {
            ...toReceiverReceipt([], true),
            expectedRecipientPeerIds: [],
            unconfirmedRecipientPeerIds: [],
            unconfirmedHopPeerIds: []
        });

        expect(next.state).toBe('acknowledged');
        expect(next.evidence).toMatchObject({
            receiptMode: 'receiver',
            expectedRecipientPeerIds: [],
            confirmedRecipientPeerIds: [],
            unconfirmedRecipientPeerIds: []
        });
    });

    it('states no receipt mode and empty recipient lists before any receipt settles', () => {
        expect(createLifecycle('receiver').evidence).toMatchObject({
            receiptMode: undefined,
            expectedRecipientPeerIds: [],
            confirmedRecipientPeerIds: [],
            unconfirmedRecipientPeerIds: []
        });
    });
});

describe('the receipt of a message handed over for its missing recipients', () => {
    const toHandedOver = () =>
        [
            toReceiverReceipt(['b', 'c'], false),
            {
                kind: 'carrier-fallback' as const,
                msgId: MSG_ID,
                traceId: 'trace-compute-al-delivery-lifecycle',
                carrier: 'rtc' as const,
                atMs: AT_MS,
                to: 'ws' as const,
                reason: 'receipt-exhausted' as const,
                detail: 'RTC receipt ended'
            }
        ].reduce(computeALDeliveryLifecycle, toQueuedLifecycle('receiver'));
    const toServerReceipt = (confirmed: readonly string[], expected: readonly string[]) => ({
        ...toReceiverReceipt([], confirmed.length === expected.length),
        carrier: 'ws' as const,
        expectedRecipientPeerIds: expected,
        confirmedRecipientPeerIds: confirmed,
        unconfirmedRecipientPeerIds: expected.filter((peerId) => !confirmed.includes(peerId))
    });
    const toServerLegEnd = (unconfirmed: readonly string[]) => ({
        kind: 'receipt-exhausted' as const,
        msgId: MSG_ID,
        traceId: 'trace-compute-al-delivery-lifecycle',
        carrier: 'ws' as const,
        atMs: AT_MS,
        mode: 'receiver' as const,
        cause: 'budget' as const,
        confirmedPeerIds: [],
        unconfirmedPeerIds: unconfirmed,
        refusedPeerIds: [],
        outsideAudiencePeerIds: [],
        refusals: [],
        detail: 'ended'
    });

    it('joins what RTC and the server each confirmed, over every receipt of the server', () => {
        const admitted = computeALDeliveryLifecycle(toHandedOver(), toServerReceipt([], ['d']));
        const complete = computeALDeliveryLifecycle(admitted, toServerReceipt(['d'], ['d']));

        expect(admitted.state).toBe('queued');
        expect(admitted.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c'],
            unconfirmedRecipientPeerIds: ['d']
        });
        expect(complete.state).toBe('acknowledged');
        expect(complete.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c', 'd'],
            unconfirmedRecipientPeerIds: []
        });
    });

    it('takes the word of the server alone when the server answers for the whole room', () => {
        const admitted = computeALDeliveryLifecycle(toHandedOver(), toServerReceipt([], ['b', 'c', 'd']));

        expect(admitted.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: [],
            unconfirmedRecipientPeerIds: ['b', 'c', 'd']
        });
    });

    it('joins no next hops, which a hop receipt lists where a recipient receipt lists recipients', () => {
        const serverHop = {
            ...toServerReceipt(['server'], ['server']),
            mode: 'hop' as const,
            confirmedHopPeerIds: ['server'],
            unconfirmedHopPeerIds: []
        };

        expect(computeALDeliveryLifecycle(toHandedOver(), serverHop).evidence).toMatchObject({
            confirmedHopPeerIds: ['server'],
            expectedRecipientPeerIds: ['server'],
            confirmedRecipientPeerIds: ['server']
        });
    });

    it('keeps the RTC confirmations when the WS leg ends its receipt unconfirmed', () => {
        const ended = computeALDeliveryLifecycle(toHandedOver(), toServerLegEnd(['d']));

        expect(ended.state).toBe('failed');
        expect(ended.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c'],
            unconfirmedRecipientPeerIds: ['d']
        });
    });

    it('keeps naming the missing recipient when the server never answered, whose end names nobody', () => {
        const ended = computeALDeliveryLifecycle(toHandedOver(), toServerLegEnd([]));

        expect(ended.state).toBe('failed');
        expect(ended.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c'],
            unconfirmedRecipientPeerIds: ['d']
        });
    });

    it('states the receipt that was asked for when neither RTC nor the server heard from anybody', () => {
        const { receiptMode, ...unanswered } = toHandedOver().evidence;
        const ended = computeALDeliveryLifecycle(
            { ...toHandedOver(), evidence: { ...unanswered, receiptMode: undefined, confirmedRecipientPeerIds: [], expectedRecipientPeerIds: [] } },
            toServerLegEnd([])
        );

        expect(receiptMode).toBe('receiver');
        expect(ended).toMatchObject({ state: 'failed', evidence: { receiptMode: 'receiver' } });
    });
});

describe('relay rejection (D50)', () => {
    it.each(
        [
            { relay: 'peer', peerId: 'relay-1', reason: 'resync-required' },
            { relay: 'trusted-server', reason: 'resync-required' },
            { relay: 'peer', peerId: 'relay-1', reason: 'membership-fenced' },
            { relay: 'trusted-server', reason: 'membership-fenced' }
        ] as const
    )('settles a queued send as rejected by a $relay relay ($reason), with that relay as its evidence', (relayRejection) => {
        const detail = `The relay refused the message: ${relayRejection.reason}.`;
        const next = computeALDeliveryLifecycle(toQueuedLifecycle('receiver'), {
            kind: 'relay-rejected',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            relayRejection,
            detail,
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        expect(next.state).toBe('rejected');
        expect(isALDeliveryTerminal(next)).toBe(true);
        expect(next.evidence.relayRejection).toEqual(relayRejection);
        expect(next.evidence.failure).toEqual({ kind: 'relay-rejected', rejection: relayRejection });
        expect(next.evidence.reason).toBe(detail);
    });

    it('fails a receipted send whose hop refused it membership-fenced, naming the hop and the reason', () => {
        const next = computeALDeliveryLifecycle(toQueuedLifecycle('receiver'), {
            kind: 'receipt-exhausted',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            mode: 'hop',
            confirmedPeerIds: [],
            refusedPeerIds: ['relay-1'],
            unconfirmedPeerIds: [],
            outsideAudiencePeerIds: [],
            cause: 'hop-refused',
            refusals: [{ peerId: 'relay-1', reason: 'membership-fenced' }],
            detail: 'Hop relay-1 refused the message: membership-fenced.',
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        expect(next.state).toBe('failed');
        expect(next.evidence.failure).toEqual({
            kind: 'receipt-exhausted',
            cause: 'hop-refused',
            refusals: [{ peerId: 'relay-1', reason: 'membership-fenced' }]
        });
        expect(next.evidence).toMatchObject({ expectedRecipientPeerIds: ['relay-1'], refusedRecipientPeerIds: ['relay-1'] });
        expect(next.evidence.relayRejection).toBeUndefined();
    });

    it('fails a receipt two recipients refused and one confirmed, naming both refusals and listing every class', () => {
        const refusals = [{ peerId: 'r3', reason: 'stale' }, { peerId: 'r1', reason: 'expired' }] as const;
        const next = computeALDeliveryLifecycle(toQueuedLifecycle('receiver'), {
            kind: 'receipt-exhausted',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            mode: 'receiver',
            confirmedPeerIds: ['r2'],
            refusedPeerIds: ['r3', 'r1'],
            unconfirmedPeerIds: [],
            outsideAudiencePeerIds: ['r4'],
            cause: 'hop-refused',
            refusals,
            detail: 'Hops r3 and r1 refused the message: r3 stale, r1 expired.',
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        expect(next.state).toBe('failed');
        expect(next.evidence.failure).toEqual({ kind: 'receipt-exhausted', cause: 'hop-refused', refusals });
        expect(next.evidence).toMatchObject({
            expectedRecipientPeerIds: ['r2', 'r3', 'r1', 'r4'],
            confirmedRecipientPeerIds: ['r2'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: ['r3', 'r1'],
            outsideAudienceRecipientPeerIds: ['r4'],
            reason: 'Hops r3 and r1 refused the message: r3 stale, r1 expired.'
        });
    });

    it('carries an acknowledgement\'s refused recipients into the evidence, the expected list being the four lists together', () => {
        const next = computeALDeliveryLifecycle(toQueuedLifecycle('receiver'), {
            kind: 'acknowledgement',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            mode: 'receiver',
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['r1', 'r2', 'r3', 'r4'],
            confirmedRecipientPeerIds: ['r2'],
            unconfirmedRecipientPeerIds: ['r4'],
            refusedRecipientPeerIds: ['r1'],
            outsideAudienceRecipientPeerIds: ['r3'],
            complete: false,
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        expect(next.evidence).toMatchObject({
            expectedRecipientPeerIds: ['r1', 'r2', 'r3', 'r4'],
            refusedRecipientPeerIds: ['r1'],
            unconfirmedRecipientPeerIds: ['r4']
        });
    });
});

describe('a late relay rejection', () => {
    it('lands as evidence on a best-effort send already terminal at transport-accepted, never reopening it', () => {
        const sent = computeALDeliveryLifecycle(
            computeALDeliveryLifecycle(createLifecycle('none'), toAttemptStartedSettlement('attempt-1')),
            toAttemptSettledSettlement({
                attemptId: 'attempt-1',
                outcome: 'sent',
                submissionAttempted: true,
                willRetry: false,
                detail: undefined
            })
        );

        const next = computeALDeliveryLifecycle(sent, {
            kind: 'relay-rejected',
            msgId: MSG_ID,
            carrier: 'ws',
            atMs: AT_MS,
            relayRejection: { relay: 'trusted-server', reason: 'resync-required' },
            detail: 'The server relay refused the message: resync-required.',
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        expect(next.state).toBe('transport-accepted');
        expect(next.lateSettlementCount).toBe(1);
        expect(next.evidence.relayRejection).toEqual({ relay: 'trusted-server', reason: 'resync-required' });
        expect(next.evidence.reason).toBeUndefined();
    });
});

describe('carrier refusal handed to the fallback carrier', () => {
    it('adds the refused leg as an evidence row and leaves the state to the retried leg', () => {
        const refused = computeALDeliveryLifecycle(createLifecycle('receiver'), {
            kind: 'carrier-refused',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            reason: 'unsupported',
            detail: 'ack receiver is unsupported for rtc multicast targets',
            traceId: 'trace-compute-al-delivery-lifecycle'
        });
        const retried = computeALDeliveryLifecycle(refused, {
            ...toAdmissionSettlement(refused, { kind: 'admitted', durable: true, queuedAttempts: 1 }),
            carrier: 'ws'
        });

        expect(refused.state).toBe('submitted');
        expect(refused.evidence.attempts).toEqual([{
            attemptId: `admission:rtc:${AT_MS}`,
            carrier: 'rtc',
            startedAtMs: AT_MS,
            settledAtMs: AT_MS,
            outcome: 'refused',
            submissionAttempted: false,
            detail: 'ack receiver is unsupported for rtc multicast targets',
            unroutableReason: undefined,
            refusalReason: 'unsupported'
        }]);
        expect(retried.state).toBe('queued');
        expect(retried.evidence.attempts).toHaveLength(1);
    });
});

describe('the hop acceptance of an RTC leg', () => {
    it.each([
        { name: 'a strict subset', acceptedPeerIds: ['b', 'c'], refusedPeerIds: ['d'] },
        { name: 'every hop', acceptedPeerIds: ['b', 'c', 'd'], refusedPeerIds: [] },
        { name: 'no hop', acceptedPeerIds: [], refusedPeerIds: ['b', 'c', 'd'] }
    ])('records $name as evidence and leaves the state to the admission', ({ acceptedPeerIds, refusedPeerIds }) => {
        const admitted = computeALDeliveryLifecycle(
            createLifecycle('none'),
            toAdmissionSettlement(createLifecycle('none'), { kind: 'admitted', durable: false, queuedAttempts: 2 })
        );
        const next = computeALDeliveryLifecycle(admitted, toHopAcceptanceSettlement(acceptedPeerIds, refusedPeerIds));

        expect(next.state).toBe(admitted.state);
        expect(next.evidence.rtcHopAcceptance).toEqual({ acceptedPeerIds, refusedPeerIds });
        expect(next.lateSettlementCount).toBe(0);
    });

    it('is absent until an RTC leg states one', () => {
        expect(createLifecycle('none').evidence.rtcHopAcceptance).toBeUndefined();
    });

    it('is not late to an admission that ends the message, since the dispatch states it first', () => {
        const stated = computeALDeliveryLifecycle(createLifecycle('none'), toHopAcceptanceSettlement(['b'], ['c']));
        const ended = computeALDeliveryLifecycle(
            stated,
            toAdmissionSettlement(stated, { kind: 'refused', reason: 'no-leader', detail: 'no-leader' }, 'none')
        );

        expect(ended.state).toBe('rejected');
        expect(ended.evidence.rtcHopAcceptance).toEqual({ acceptedPeerIds: ['b'], refusedPeerIds: ['c'] });
        expect(ended.lateSettlementCount).toBe(0);
    });

    it('still lands, counted late, on a lifecycle whose transport acceptance already ended it', () => {
        const ended = computeALDeliveryLifecycle(createLifecycle('none'), {
            kind: 'attempt-settled',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: AT_MS,
            attemptId: 'attempt-1',
            outcome: 'sent',
            submissionAttempted: true,
            detail: undefined,
            willRetry: false,
            traceId: 'trace-compute-al-delivery-lifecycle'
        });
        const next = computeALDeliveryLifecycle(ended, toHopAcceptanceSettlement(['b'], ['c']));

        expect(ended.state).toBe('transport-accepted');
        expect(next.state).toBe('transport-accepted');
        expect(next.evidence.rtcHopAcceptance).toEqual({ acceptedPeerIds: ['b'], refusedPeerIds: ['c'] });
        expect(next.lateSettlementCount).toBe(1);
    });
});

function toHopAcceptanceSettlement(
    acceptedPeerIds: readonly string[],
    refusedPeerIds: readonly string[]
): ALDeliverySettlement {
    return {
        kind: 'hop-acceptance',
        msgId: MSG_ID,
        carrier: 'rtc',
        atMs: AT_MS,
        acceptedPeerIds,
        refusedPeerIds,
        traceId: 'trace-compute-al-delivery-lifecycle'
    };
}

describe('a durable send admitted without storage', () => {
    it('records the downgrade as evidence and leaves the state to the volatile admission', () => {
        const downgraded = computeALDeliveryLifecycle(createLifecycle('receiver'), {
            kind: 'durability-downgrade',
            msgId: MSG_ID,
            carrier: 'ws',
            atMs: AT_MS,
            requested: 'local-outbox',
            cause: 'quota',
            traceId: 'trace-compute-al-delivery-lifecycle'
        });
        const admitted = computeALDeliveryLifecycle(
            downgraded,
            toAdmissionSettlement(downgraded, {
                kind: 'admitted',
                durable: false,
                queuedAttempts: 1
            })
        );

        expect(downgraded.state).toBe('submitted');
        expect(downgraded.evidence.durabilityDowngrade).toEqual({
            requested: 'local-outbox',
            cause: 'quota'
        });
        expect(admitted.state).toBe('queued');
        expect(admitted.evidence).toMatchObject({
            admittedDurable: false,
            durabilityDowngrade: { requested: 'local-outbox', cause: 'quota' }
        });
    });

    it('states no downgrade before one is settled', () => {
        expect(createLifecycle('receiver').evidence.durabilityDowngrade).toBeUndefined();
    });
});

describe('transport-accepted terminality', () => {
    it.each([
        { ackMode: 'none' as const, expectedTerminal: true },
        { ackMode: 'receiver' as const, expectedTerminal: false },
        { ackMode: 'all-logical-recipients' as const, expectedTerminal: false },
        { ackMode: 'group-leader' as const, expectedTerminal: false }
    ])('is terminal only for ackMode=none (got $ackMode)', ({ ackMode, expectedTerminal }) => {
        expect(isALDeliveryTerminalState('transport-accepted', ackMode)).toBe(expectedTerminal);
    });

    it('matches isALDeliveryTerminal on a lifecycle that actually reached transport-accepted', () => {
        const opened = computeALDeliveryLifecycle(createLifecycle('none'), toAttemptStartedSettlement('attempt-1'));
        const sent = computeALDeliveryLifecycle(
            opened,
            toAttemptSettledSettlement({
                attemptId: 'attempt-1',
                outcome: 'sent',
                submissionAttempted: true,
                willRetry: false,
                detail: undefined
            })
        );

        expect(sent.state).toBe('transport-accepted');
        expect(isALDeliveryTerminal(sent)).toBe(true);
        expect(isALDeliveryTerminal({ ...sent, ackMode: 'receiver', receiptAlgo: 'receiver' })).toBe(false);
    });

    it('keeps an ackMode=none lifecycle at transport-accepted against a further settlement, through the reducer', () => {
        const opened = computeALDeliveryLifecycle(createLifecycle('none'), toAttemptStartedSettlement('attempt-1'));
        const sent = computeALDeliveryLifecycle(
            opened,
            toAttemptSettledSettlement({
                attemptId: 'attempt-1',
                outcome: 'sent',
                submissionAttempted: true,
                willRetry: false,
                detail: undefined
            })
        );
        expect(sent.state).toBe('transport-accepted');

        const next = computeALDeliveryLifecycle(sent, {
            kind: 'expired',
            msgId: sent.msgId,
            carrier: 'rtc',
            atMs: AT_MS + 1,
            detail: 'late expiry, ignored',
            traceId: 'trace-compute-al-delivery-lifecycle'
        });

        expect(next.state).toBe('transport-accepted');
        expect(next.lateSettlementCount).toBe(1);
    });

    it.each([
        { ackMode: 'none' as const, receiptAlgo: 'none' as const, expectedTerminal: true },
        { ackMode: 'none' as const, receiptAlgo: 'hop' as const, expectedTerminal: false },
        { ackMode: 'none' as const, receiptAlgo: 'subtree' as const, expectedTerminal: false },
        { ackMode: 'none' as const, receiptAlgo: 'receiver' as const, expectedTerminal: false },
        { ackMode: 'receiver' as const, receiptAlgo: 'none' as const, expectedTerminal: true }
    ])(
        'ends at transport-accepted only when the tracked receipt is none (ackMode $ackMode, receiptAlgo $receiptAlgo)',
        ({ ackMode, receiptAlgo, expectedTerminal }) => {
            const lifecycle = {
                ...createLifecycle(ackMode),
                state: 'transport-accepted' as const,
                receiptAlgo
            };

            expect(isALDeliveryTerminal(lifecycle)).toBe(expectedTerminal);
        }
    );
});

describe('the receipt the admitting carrier tracks (R-S3a-4)', () => {
    const ADMITTED: ALDeliveryAdmissionVerdict = { kind: 'admitted', durable: true, queuedAttempts: 1 };

    it('settles to a weaker tracked receipt, records the downgrade and ends at transport-accepted', () => {
        const opened = { ...createLifecycle('none'), receiptAlgo: 'hop' as const };

        const admitted = computeALDeliveryLifecycle(opened, toAdmissionSettlement(opened, ADMITTED, 'none'));
        const sent = toSentLifecycle(admitted);

        expect(admitted.receiptAlgo).toBe('none');
        expect(admitted.evidence.receiptDowngrade).toEqual({ requested: 'hop', tracked: 'none' });
        expect(sent.state).toBe('transport-accepted');
        expect(isALDeliveryTerminal(sent)).toBe(true);
    });

    it.each([
        { resolved: 'receiver' as const, tracked: 'subtree' as const },
        { resolved: 'subtree' as const, tracked: 'hop' as const }
    ])('records a downgrade from $resolved to $tracked and stays open for the tracked receipt', ({ resolved, tracked }) => {
        const opened = { ...createLifecycle('receiver'), receiptAlgo: resolved };

        const sent = toSentLifecycle(computeALDeliveryLifecycle(opened, toAdmissionSettlement(opened, ADMITTED, tracked)));

        expect(sent).toMatchObject({ state: 'transport-accepted', receiptAlgo: tracked });
        expect(sent.evidence.receiptDowngrade).toEqual({ requested: resolved, tracked });
        expect(isALDeliveryTerminal(sent)).toBe(false);
    });

    it.each(['none', 'hop', 'subtree', 'receiver'] as const)(
        'records no downgrade when the carrier tracks the resolved receipt (%s)',
        (algo) => {
            const opened = { ...createLifecycle('receiver'), receiptAlgo: algo };

            const admitted = computeALDeliveryLifecycle(opened, toAdmissionSettlement(opened, ADMITTED, algo));

            expect(admitted.receiptAlgo).toBe(algo);
            expect(admitted.evidence.receiptDowngrade).toBeUndefined();
        }
    );

    it('applies the tracked receipt of a duplicate admission', () => {
        const opened = { ...createLifecycle('receiver'), receiptAlgo: 'hop' as const };

        const duplicate = computeALDeliveryLifecycle(opened, toAdmissionSettlement(opened, { kind: 'duplicate' }, 'none'));

        expect(duplicate.receiptAlgo).toBe('none');
        expect(duplicate.evidence.receiptDowngrade).toEqual({ requested: 'hop', tracked: 'none' });
    });

    it('ignores the tracked receipt of a verdict that admitted nothing', () => {
        const opened = { ...createLifecycle('receiver'), receiptAlgo: 'hop' as const };

        const unroutable = computeALDeliveryLifecycle(
            opened,
            toAdmissionSettlement(opened, { kind: 'unroutable', reason: 'no-route', detail: 'no rtc peers' }, 'none')
        );

        expect(unroutable.receiptAlgo).toBe('hop');
        expect(unroutable.evidence.receiptDowngrade).toBeUndefined();
    });

    it('keeps the first downgrade when a later admission tracks the same weaker receipt', () => {
        const opened = { ...createLifecycle('receiver'), receiptAlgo: 'hop' as const };
        const admitted = computeALDeliveryLifecycle(opened, toAdmissionSettlement(opened, ADMITTED, 'none'));

        const duplicate = computeALDeliveryLifecycle(admitted, toAdmissionSettlement(admitted, { kind: 'duplicate' }, 'none'));

        expect(duplicate.evidence.receiptDowngrade).toEqual({ requested: 'hop', tracked: 'none' });
    });

    it('starts with no downgrade', () => {
        expect(createLifecycle('receiver').evidence.receiptDowngrade).toBeUndefined();
    });

    // Task 2 re-review N1: the admission reaches the handle after the carrier's own work only if the
    // work outruns the admission's return, which a memory lane shortens. The late admission still
    // applies its receipt and evidence, but never moves the state back to `queued`.
    it.each([
        { tracked: 'none' as const, terminal: true },
        { tracked: 'hop' as const, terminal: false }
    ])('keeps transport-accepted when the admission tracking $tracked lands after the sent attempt', ({ tracked, terminal }) => {
        const opened = { ...createLifecycle('receiver'), receiptAlgo: 'hop' as const };

        const admitted = computeALDeliveryLifecycle(toSentLifecycle(opened), toAdmissionSettlement(opened, ADMITTED, tracked));

        expect(admitted).toMatchObject({ state: 'transport-accepted', receiptAlgo: tracked });
        expect(admitted.evidence.admittedAtMs).toBe(AT_MS);
        expect(isALDeliveryTerminal(admitted)).toBe(terminal);
    });

    // Review m2: over `ack: none` the sent attempt already ended the handle at `transport-accepted`. A late
    // admission is additive evidence there: it lands its durability and never changes terminality.
    it.each([
        { tracked: 'none' as const, receiptAlgo: 'none' as const },
        { tracked: 'hop' as const, receiptAlgo: 'none' as const }
    ])('records a late admission tracking $tracked on a handle already terminal at transport-accepted', ({ tracked, receiptAlgo }) => {
        const opened = createLifecycle('none');
        const sent = toSentLifecycle(opened);
        expect(isALDeliveryTerminal(sent)).toBe(true);

        const admitted = computeALDeliveryLifecycle(sent, toAdmissionSettlement(opened, ADMITTED, tracked));

        expect(admitted).toMatchObject({ state: 'transport-accepted', receiptAlgo, lateSettlementCount: 1 });
        expect(admitted.evidence).toMatchObject({ admittedAtMs: AT_MS, admittedDurable: true });
        expect(isALDeliveryTerminal(admitted)).toBe(true);
    });

    // Task 4 re-review N1: the never-reopen rule holds on every terminal state, not only on `transport-accepted`.
    it.each([
        { state: 'cancelled' as const, settlement: toCancelledSettlement() },
        {
            state: 'expired' as const,
            settlement: {
                kind: 'expired' as const,
                msgId: MSG_ID,
                carrier: 'rtc' as const,
                atMs: AT_MS,
                detail: 'deadline passed',
                traceId: 'trace-compute-al-delivery-lifecycle'
            }
        }
    ])('keeps $state when a late admission lands and records its evidence', ({ state, settlement }) => {
        const opened = createLifecycle('receiver');
        const ended = computeALDeliveryLifecycle(opened, settlement);
        expect(isALDeliveryTerminal(ended)).toBe(true);

        const admitted = computeALDeliveryLifecycle(ended, toAdmissionSettlement(opened, ADMITTED, 'hop'));

        expect(admitted).toMatchObject({ state, receiptAlgo: 'hop', lateSettlementCount: 1 });
        expect(admitted.evidence).toMatchObject({
            admittedAtMs: AT_MS,
            admittedDurable: true,
            receiptDowngrade: { requested: 'receiver', tracked: 'hop' }
        });
        expect(isALDeliveryTerminal(admitted)).toBe(true);
    });
});

function toSentLifecycle(admitted: ALDeliveryLifecycle): ALDeliveryLifecycle {
    const opened = computeALDeliveryLifecycle(admitted, toAttemptStartedSettlement('attempt-1'));
    return computeALDeliveryLifecycle(
        opened,
        toAttemptSettledSettlement({
            attemptId: 'attempt-1',
            outcome: 'sent',
            submissionAttempted: true,
            willRetry: false,
            detail: undefined
        })
    );
}

describe('attempt-settled failed/no-targets alongside another sent hop (ruling R3)', () => {
    it('leaves transport-accepted and settles both rows when another hop already carried the message', () => {
        const openedA = computeALDeliveryLifecycle(createLifecycle('receiver'), toAttemptStartedSettlement('attempt-a'));
        const sent = computeALDeliveryLifecycle(
            openedA,
            toAttemptSettledSettlement({
                attemptId: 'attempt-a',
                outcome: 'sent',
                submissionAttempted: true,
                willRetry: false,
                detail: undefined
            })
        );
        expect(sent.state).toBe('transport-accepted');

        const next = computeALDeliveryLifecycle(
            sent,
            toAttemptSettledSettlement({
                attemptId: 'attempt-b',
                outcome: 'failed',
                submissionAttempted: true,
                willRetry: false,
                detail: 'attempt-b failed'
            })
        );

        expect(next.state).toBe('transport-accepted');
        expect(next.evidence.attempts).toEqual([
            {
                attemptId: 'attempt-a',
                carrier: 'rtc',
                startedAtMs: AT_MS,
                settledAtMs: AT_MS,
                outcome: 'sent',
                submissionAttempted: true,
                detail: undefined
            },
            {
                attemptId: 'attempt-b',
                carrier: 'rtc',
                startedAtMs: AT_MS,
                settledAtMs: AT_MS,
                outcome: 'failed',
                submissionAttempted: true,
                detail: 'attempt-b failed'
            }
        ]);
    });

    it('still moves to failed when no attempt has outcome sent', () => {
        const opened = computeALDeliveryLifecycle(createLifecycle('receiver'), toAttemptStartedSettlement('attempt-a'));

        const next = computeALDeliveryLifecycle(
            opened,
            toAttemptSettledSettlement({
                attemptId: 'attempt-a',
                outcome: 'failed',
                submissionAttempted: true,
                willRetry: false,
                detail: 'no hop carried the message'
            })
        );

        expect(next.state).toBe('failed');
        expect(next.evidence.reason).toBe('no hop carried the message');
    });
});

describe('AL_DELIVERY_ADMITTED_STATES', () => {
    it('equals every delivery state except submitted', () => {
        expect(AL_DELIVERY_ADMITTED_STATES).toEqual(AL_DELIVERY_STATES.filter((state) => state !== 'submitted'));
        expect(AL_DELIVERY_ADMITTED_STATES).not.toContain('submitted');
    });
});

describe('hasALDeliveryDurableWork', () => {
    it.each<ALDeliveryAdmissionVerdict>([
        { kind: 'admitted', durable: true, queuedAttempts: 0 },
        { kind: 'duplicate' },
        { kind: 'pending' }
    ])('reports durable work for verdict kind $kind', (verdict) => {
        expect(hasALDeliveryDurableWork(verdict)).toBe(true);
    });

    it.each<ALDeliveryAdmissionVerdict>([
        { kind: 'admitted', durable: false, queuedAttempts: 0 },
        { kind: 'deferred', reason: 'not-yet-in-sync', detail: 'not yet in sync' },
        { kind: 'refused', reason: 'unauthorized', detail: 'not authorized' },
        { kind: 'refused', reason: 'malformed', detail: 'malformed' },
        { kind: 'unroutable', reason: 'no-route', detail: 'no route' },
        { kind: 'superseded', detail: 'superseded' },
        { kind: 'expired', detail: 'expired' },
        { kind: 'skipped', reason: 'disposed', detail: 'disposed' },
        { kind: 'failed', detail: 'failed' }
    ])('reports no durable work for verdict kind $kind', (verdict) => {
        expect(hasALDeliveryDurableWork(verdict)).toBe(false);
    });
});

describe('immutability', () => {
    it('never mutates a frozen previous lifecycle and returns new objects', () => {
        const previous = deepFreeze(createLifecycle('receiver'));
        const beforeSnapshot = JSON.parse(JSON.stringify(previous));
        expect(Object.isFrozen(previous)).toBe(true);

        const next = computeALDeliveryLifecycle(previous, toAttemptStartedSettlement('attempt-1'));

        expect(previous).toEqual(beforeSnapshot);
        expect(next).not.toBe(previous);
        expect(next.evidence).not.toBe(previous.evidence);
        expect(next.evidence.attempts).not.toBe(previous.evidence.attempts);
    });
});

describe.each(AL_ACK_MODES)('computeALDeliveryDeadline (ackMode=%s)', (ackMode) => {
    it('leaves a lifecycle without a deadline unchanged', () => {
        const previous = createLifecycle(ackMode);

        expect(computeALDeliveryDeadline(previous, EXPIRES_AT_MS + 1_000_000)).toBe(previous);
    });

    it('leaves a lifecycle unchanged while its deadline is still ahead', () => {
        const previous = createExpiringLifecycle(ackMode);

        expect(computeALDeliveryDeadline(previous, EXPIRES_AT_MS - 1)).toBe(previous);
    });

    it('expires the lifecycle at the deadline and states the reason', () => {
        const previous = createExpiringLifecycle(ackMode);

        const next = computeALDeliveryDeadline(previous, EXPIRES_AT_MS);

        expect(next.state).toBe('expired');
        expect(next.evidence.reason).toBe('The deadline elapsed before a terminal settlement.');
        expectSameIdentity(next, previous);
    });

    it('expires the lifecycle after the deadline', () => {
        const previous = createExpiringLifecycle(ackMode);

        expect(computeALDeliveryDeadline(previous, EXPIRES_AT_MS + 5_000).state).toBe('expired');
    });

    it('leaves an already terminal lifecycle unchanged after the deadline', () => {
        const terminal = computeALDeliveryLifecycle(createExpiringLifecycle(ackMode), toCancelledSettlement());
        expect(isALDeliveryTerminal(terminal)).toBe(true);

        expect(computeALDeliveryDeadline(terminal, EXPIRES_AT_MS + 5_000)).toBe(terminal);
    });
});

describe('computeALDeliveryDeadline against a best-effort transport acceptance', () => {
    it('leaves the terminal transport-accepted state of a best-effort send unchanged', () => {
        const accepted = computeALDeliveryLifecycle(
            createExpiringLifecycle('none'),
            toAttemptSettledSettlement({
                attemptId: 'attempt-1',
                outcome: 'sent',
                submissionAttempted: true,
                willRetry: false,
                detail: undefined
            })
        );
        expect(accepted.state).toBe('transport-accepted');
        expect(isALDeliveryTerminal(accepted)).toBe(true);

        expect(computeALDeliveryDeadline(accepted, EXPIRES_AT_MS + 5_000)).toBe(accepted);
    });
});

describe.each(AL_ACK_MODES)('computeALDeliveryUnobservable (ackMode=%s)', (ackMode) => {
    it('marks a live lifecycle unobservable and states the reason', () => {
        const previous = createLifecycle(ackMode);

        const next = computeALDeliveryUnobservable(previous);

        expect(next.state).toBe('unobservable');
        expect(next.evidence.reason).toBe('The observation was lost before a terminal settlement.');
        expect(isALDeliveryTerminal(next)).toBe(true);
        expectSameIdentity(next, previous);
    });

    it('leaves an already terminal lifecycle unchanged', () => {
        const terminal = computeALDeliveryLifecycle(createLifecycle(ackMode), toCancelledSettlement());
        expect(isALDeliveryTerminal(terminal)).toBe(true);

        expect(computeALDeliveryUnobservable(terminal)).toBe(terminal);
    });
});

describe('registry transition immutability', () => {
    it('never mutates a frozen lifecycle when the deadline elapses', () => {
        const previous = deepFreeze(createExpiringLifecycle('receiver'));

        const next = computeALDeliveryDeadline(previous, EXPIRES_AT_MS);

        expect(previous.state).toBe('submitted');
        expect(previous.evidence.reason).toBeUndefined();
        expect(next).not.toBe(previous);
        expect(next.evidence).not.toBe(previous.evidence);
    });

    it('never mutates a frozen lifecycle when the observation is lost', () => {
        const previous = deepFreeze(createLifecycle('receiver'));

        const next = computeALDeliveryUnobservable(previous);

        expect(previous.state).toBe('submitted');
        expect(previous.evidence.reason).toBeUndefined();
        expect(next).not.toBe(previous);
        expect(next.evidence).not.toBe(previous.evidence);
    });
});

function createLifecycle(ackMode: ALAckMode): ALDeliveryLifecycle {
    return createInitialALDeliveryLifecycle({
        msgId: MSG_ID,
        typeId: 'chat.private-text.v1',
        ackMode,
        receiptAlgo: toReceiptAlgo(ackMode),
        expiresAtMs: undefined,
        submittedAtMs: SUBMITTED_AT_MS
    });
}

function toReceiptAlgo(ackMode: ALAckMode): ALAckAlgo {
    if (ackMode === 'none') {
        return 'none';
    }
    return ackMode === 'group-leader' ? 'leader' : 'receiver';
}

function createExpiringLifecycle(ackMode: ALAckMode): ALDeliveryLifecycle {
    return createInitialALDeliveryLifecycle({
        msgId: MSG_ID,
        typeId: 'chat.private-text.v1',
        ackMode,
        receiptAlgo: ackMode === 'none' ? 'none' : 'receiver',
        expiresAtMs: EXPIRES_AT_MS,
        submittedAtMs: SUBMITTED_AT_MS
    });
}

function toCancelledSettlement(): Extract<ALDeliverySettlement, Readonly<{ kind: 'cancelled'; }>> {
    return { kind: 'cancelled', msgId: MSG_ID, carrier: 'rtc', atMs: AT_MS, traceId: 'trace-compute-al-delivery-lifecycle' };
}

function toQueuedLifecycle(ackMode: ALAckMode): ALDeliveryLifecycle {
    const opened = createLifecycle(ackMode);
    return computeALDeliveryLifecycle(
        opened,
        toAdmissionSettlement(opened, { kind: 'admitted', durable: true, queuedAttempts: 1 })
    );
}

/** A `receiver` receipt over the frozen audience b, c and d; the hop lists carry the same peers as today. */
function toReceiverReceipt(
    confirmed: readonly string[],
    complete: boolean
): Extract<ALDeliverySettlement, Readonly<{ kind: 'acknowledgement'; }>> {
    const unconfirmed = ['b', 'c', 'd'].filter((peerId) => !confirmed.includes(peerId));
    return {
        kind: 'acknowledgement',
        msgId: MSG_ID,
        carrier: 'rtc',
        atMs: AT_MS,
        mode: 'receiver',
        confirmedHopPeerIds: confirmed,
        unconfirmedHopPeerIds: unconfirmed,
        expectedRecipientPeerIds: ['b', 'c', 'd'],
        confirmedRecipientPeerIds: confirmed,
        unconfirmedRecipientPeerIds: unconfirmed,
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete,
        traceId: 'trace-compute-al-delivery-lifecycle'
    };
}

function toSupersededSettlement(): Extract<ALDeliverySettlement, Readonly<{ kind: 'superseded'; }>> {
    return {
        kind: 'superseded',
        msgId: MSG_ID,
        carrier: 'rtc',
        atMs: AT_MS,
        replacementMsgId: 'msg-2',
        detail: 'A newer message replaced this one.',
        traceId: 'trace-compute-al-delivery-lifecycle'
    };
}

function expectSameIdentity(next: ALDeliveryLifecycle, previous: ALDeliveryLifecycle): void {
    expect(next.msgId).toBe(previous.msgId);
    expect(next.typeId).toBe(previous.typeId);
    expect(next.ackMode).toBe(previous.ackMode);
    expect(next.expiresAtMs).toBe(previous.expiresAtMs);
}

/** By default the carrier tracks the receipt the lifecycle resolved, so the admission downgrades nothing. */
function toAdmissionSettlement(
    previous: ALDeliveryLifecycle,
    verdict: ALDeliveryAdmissionVerdict,
    trackedReceiptAlgo: ALAckAlgo = previous.receiptAlgo
): Extract<ALDeliverySettlement, Readonly<{ kind: 'admission'; }>> {
    return {
        kind: 'admission',
        msgId: previous.msgId,
        carrier: 'rtc',
        atMs: AT_MS,
        verdict,
        trackedReceiptAlgo,
        traceId: 'trace-compute-al-delivery-lifecycle'
    };
}

function toAttemptStartedSettlement(
    attemptId: string
): Extract<ALDeliverySettlement, Readonly<{ kind: 'attempt-started'; }>> {
    return { kind: 'attempt-started', msgId: MSG_ID, carrier: 'rtc', atMs: AT_MS, attemptId, traceId: 'trace-compute-al-delivery-lifecycle' };
}

interface AttemptSettledOverrides {
    readonly attemptId: string;
    readonly outcome: ALDeliveryAttemptOutcome;
    readonly submissionAttempted: boolean;
    readonly willRetry: boolean;
    readonly detail: string | undefined;
}

function toAttemptSettledSettlement(
    overrides: AttemptSettledOverrides
): Extract<ALDeliverySettlement, Readonly<{ kind: 'attempt-settled'; }>> {
    return {
        kind: 'attempt-settled',
        msgId: MSG_ID,
        carrier: 'rtc',
        atMs: AT_MS,
        attemptId: overrides.attemptId,
        outcome: overrides.outcome,
        submissionAttempted: overrides.submissionAttempted,
        detail: overrides.detail,
        willRetry: overrides.willRetry,
        traceId: 'trace-compute-al-delivery-lifecycle'
    };
}

function deepFreeze<T>(value: T): T {
    if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
}
