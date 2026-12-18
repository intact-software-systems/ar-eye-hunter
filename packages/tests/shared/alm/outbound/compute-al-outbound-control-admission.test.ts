import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage, type ALAckStatus } from '@shared/al-contracts/al-control.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALStoredOutboundMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import type { ALOutboundAckTrackingPlan } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    computeALOutboundControlAdmission,
    toALOutboundControlSettlements,
    type ALControlAdmissionRead
} from '@shared/alm/outbound/compute-al-outbound-control-admission.ts';
import type { ALOutboundControlAdmissionResult } from '@shared/alm/outbound/control/read-al-outbound-recipient-proof.ts';
import { toALOutboundControlRepairHint } from '@shared/alm/outbound/control/to-al-outbound-control-repair-hint.ts';
import { toALOutboundEndingRefusals } from '@shared/alm/outbound/control/to-al-outbound-receipt-exhausted-fact.ts';
import type { ALOutboundFirstHopWaitSnapshot } from '@shared/alm/outbound/first-hop/compute-al-outbound-first-hop-wait.ts';
import { toALOutboundFirstHopTimeoutEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { computeALOutboundPeerRefusalWrite } from '@shared/alm/outbound/transition-al-outbound-pending-ack.ts';
import { validateALOutboundControlAdmission } from '@shared/alm/outbound/validate-al-outbound-control-admission.ts';

import {
    createDefaultOutboundTestRuntime,
    createOutboundMessage,
    enqueueOutboundOrThrow
} from '../outbound-runtime-test-fixture.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';

/** A `receiver` receipt on two frozen recipients, sent through one relay that is neither of them. */
const RECEIVER_TRACKING: ALOutboundAckTrackingPlan = {
    enabled: true,
    timeoutMs: 100,
    maxAttempts: 0,
    expectedPeerIds: ['r1', 'r2'],
    nextHopPeerIds: ['relay'],
    mode: 'receiver'
};

interface OriginFixture {
    readonly msg: ALMessage;
    readonly facts: readonly ALDeliverySettlement[];
    accept(control: ALMessage): Promise<string>;
    admit(control: ALMessage): Promise<ALOutboundControlAdmissionResult>;
}

async function createOriginFixture(
    id: string,
    tracking: ALOutboundAckTrackingPlan = RECEIVER_TRACKING
): Promise<OriginFixture> {
    const facts: ALDeliverySettlement[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        settlements: (fact) => facts.push(fact),
        sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true }),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
            ackTracking: tracking
        })
    });
    const msg = createOutboundMessage(id);
    await enqueueOutboundOrThrow(runtime, msg);
    // Only what the controls state from here on: the dispatch's own facts are not under test.
    facts.splice(0);
    return {
        msg,
        facts,
        accept: async (control) => {
            const result = await runtime.acceptControlMessage(control, 'peer');
            return result.kind === 'rejected' ? result.reason : result.kind;
        },
        admit: async (control) => await runtime.acceptControlMessage(control, 'peer')
    };
}

/** The relay forwards a recipient's `not-subscribed` NACK, readdressed from itself (PL9, PL16). */
function toRelayedNack(msg: ALMessage, logicalRecipientPeerId: string, fromPeerId = 'relay'): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${logicalRecipientPeerId}`, ts: Date.now(), senderId: fromPeerId, traceId: 'trace-outside' },
        toTestALNackPayload({
            msgId: msg.id.msgId,
            fromPeerId,
            toPeerId: 'self',
            logicalRecipientPeerId,
            reason: 'not-subscribed',
            observedAtEpochMs: Date.now()
        })
    );
}

/** A recipient's own `before-entry` NACK: the frozen copy reached it below the position it entered the track at. */
function toBeforeEntryNack(msg: ALMessage, logicalRecipientPeerId: string): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `before-entry-${logicalRecipientPeerId}`, ts: Date.now(), senderId: logicalRecipientPeerId, traceId: 'trace-outside' },
        toTestALNackPayload({
            msgId: msg.id.msgId,
            fromPeerId: logicalRecipientPeerId,
            toPeerId: 'self',
            logicalRecipientPeerId,
            reason: 'before-entry',
            observedAtEpochMs: Date.now()
        })
    );
}

interface OwnAck {
    readonly fromPeerId: string;
    readonly status: ALAckStatus;
}

/** A recipient's own ACK a relay forwards from below it, or a direct hop's own ACK naming itself. */
function toRelayedAck(msg: ALMessage, logicalRecipientPeerId: string, own?: OwnAck): ALMessage {
    const fromPeerId = own?.fromPeerId ?? 'relay';
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${logicalRecipientPeerId}-${own?.status ?? 'delivered'}`, ts: Date.now(), senderId: fromPeerId, traceId: 'trace-outside' },
        toTestALAckPayload({
            ackedMsgId: msg.id.msgId,
            fromPeerId,
            toPeerId: 'self',
            originPeerId: 'self',
            logicalRecipientPeerId,
            carrier: 'rtc',
            status: own?.status ?? 'delivered',
            observedAtEpochMs: Date.now()
        })
    );
}

function toAcknowledgements(facts: readonly ALDeliverySettlement[]) {
    return facts.flatMap((fact) =>
        fact.kind === 'acknowledgement'
            ? [{
                confirmed: fact.confirmedRecipientPeerIds,
                unconfirmed: fact.unconfirmedRecipientPeerIds,
                outside: fact.outsideAudienceRecipientPeerIds,
                confirmedHops: fact.confirmedHopPeerIds,
                complete: fact.complete
            }]
            : []
    );
}

describe('a not-subscribed NACK at the origin (PL10, PL16)', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('records the recipient outside the audience, whichever hop relayed it, without ending the receipt', async () => {
        const origin = await createOriginFixture('outside-recorded');

        expect(await origin.accept(toRelayedNack(origin.msg, 'r2'))).toBe('committed');

        expect(toAcknowledgements(origin.facts)).toEqual([{ confirmed: [], unconfirmed: ['r1'], outside: ['r2'], confirmedHops: [], complete: false }]);
        expect(origin.facts.map((fact) => fact.kind)).toEqual(['acknowledgement']);
    });

    it('completes with one recipient confirmed and one outside, stating no refusal', async () => {
        const origin = await createOriginFixture('outside-completes');

        await origin.accept(toRelayedNack(origin.msg, 'r2'));
        expect(await origin.accept(toRelayedAck(origin.msg, 'r1'))).toBe('committed');

        expect(toAcknowledgements(origin.facts).at(-1)).toEqual({ confirmed: ['r1'], unconfirmed: [], outside: ['r2'], confirmedHops: [], complete: true });
        expect(origin.facts.map((fact) => fact.kind)).toEqual(['acknowledgement', 'acknowledgement']);
    });

    it('ignores a repeated NACK, a NACK for a confirmed recipient and an ACK for one outside', async () => {
        const origin = await createOriginFixture('outside-repeated');
        await origin.accept(toRelayedNack(origin.msg, 'r2'));
        await origin.accept(toRelayedAck(origin.msg, 'r1'));

        expect([
            await origin.accept(toRelayedNack(origin.msg, 'r2')),
            await origin.accept(toRelayedNack(origin.msg, 'r1')),
            await origin.accept(toRelayedAck(origin.msg, 'r2'))
        ]).toEqual([
            'AL control was already admitted; AL not-subscribed NACK names no recipient the receipt still owes',
            'AL not-subscribed NACK names no recipient the receipt still owes',
            'AL acknowledgement confirms no peer of the pending outbound receipt'
        ]);
    });

    it('a `not-subscribed` NACK naming a recipient no longer owed stays `rejected`, though it repeats one admitted', async () => {
        const origin = await createOriginFixture('outside-repeated-kind');
        await origin.accept(toRelayedNack(origin.msg, 'r2'));
        await origin.accept(toRelayedAck(origin.msg, 'r1'));

        expect(await origin.admit(toRelayedNack(origin.msg, 'r2'))).toEqual({
            kind: 'rejected',
            reason: 'AL control was already admitted; AL not-subscribed NACK names no recipient the receipt still owes'
        });
    });

    it('refuses a NACK naming a recipient the receipt never expected', async () => {
        const origin = await createOriginFixture('outside-unknown');

        expect(await origin.accept(toRelayedNack(origin.msg, 'stranger')))
            .toBe('AL not-subscribed NACK names no recipient the receipt still owes');
        expect(origin.facts).toEqual([]);
    });

    // I1: a relayed NACK comes from a next hop of this message or from a peer the receipt expects, never a bystander.
    it('refuses a NACK from a peer that is neither a hop of the message nor a recipient the receipt expects', async () => {
        const origin = await createOriginFixture('outside-bystander');

        expect(await origin.accept(toRelayedNack(origin.msg, 'r2', 'bystander')))
            .toBe('AL not-subscribed NACK comes from no hop or recipient of this message');
        expect(origin.facts).toEqual([]);
    });

    it('admits a recipient\'s own NACK beside the relay\'s', async () => {
        const origin = await createOriginFixture('outside-own');

        expect(await origin.accept(toRelayedNack(origin.msg, 'r2', 'r2'))).toBe('committed');
    });

    it('keeps a receipt whose every recipient is outside open, and states receipt-exhausted at its deadline', async () => {
        vi.useFakeTimers();
        const origin = await createOriginFixture('all-outside');

        await origin.accept(toRelayedNack(origin.msg, 'r1'));
        await origin.accept(toRelayedNack(origin.msg, 'r2'));
        expect(toAcknowledgements(origin.facts).at(-1)).toEqual({ confirmed: [], unconfirmed: [], outside: ['r1', 'r2'], confirmedHops: [], complete: false });

        await vi.advanceTimersByTimeAsync(102);

        expect(origin.facts.at(-1)).toMatchObject({
            kind: 'receipt-exhausted',
            confirmedPeerIds: [],
            refusedPeerIds: [],
            unconfirmedPeerIds: [],
            outsideAudiencePeerIds: ['r1', 'r2'],
            cause: 'budget'
        });
    });

    describe('beside the hop view', () => {
        const DIRECT_HOPS: ALOutboundAckTrackingPlan = { ...RECEIVER_TRACKING, nextHopPeerIds: ['r1', 'r2'] };

        it('admits a not-subscribed hop\'s completion ACK as the end of that hop, confirming nobody', async () => {
            const origin = await createOriginFixture('outside-hop-completed', DIRECT_HOPS);

            await origin.accept(toRelayedNack(origin.msg, 'r2', 'r2'));
            expect(await origin.accept(toRelayedAck(origin.msg, 'r2', { fromPeerId: 'r2', status: 'subtree-complete-not-subscribed' })))
                .toBe('committed');

            expect(toAcknowledgements(origin.facts).at(-1)).toEqual({
                confirmed: [],
                unconfirmed: ['r1'],
                outside: ['r2'],
                confirmedHops: ['r2'],
                complete: false
            });
        });

        // I2: the origin reads a direct hop's confirms-nobody completion as its NACK, as every relay does.
        it('records a not-subscribed hop outside from its completion ACK when its NACK was lost', async () => {
            const origin = await createOriginFixture('outside-nack-lost', DIRECT_HOPS);

            await origin.accept(toRelayedAck(origin.msg, 'r1', { fromPeerId: 'r1', status: 'delivered' }));
            expect(await origin.accept(toRelayedAck(origin.msg, 'r2', { fromPeerId: 'r2', status: 'subtree-complete-not-subscribed' })))
                .toBe('committed');

            expect(toAcknowledgements(origin.facts).at(-1)).toEqual({
                confirmed: ['r1'],
                unconfirmed: [],
                outside: ['r2'],
                confirmedHops: ['r1', 'r2'],
                complete: true
            });
        });

        it('states the hops the ACKs completed when a NACK completes the receipt after them', async () => {
            const origin = await createOriginFixture('outside-after-ack', DIRECT_HOPS);

            await origin.accept(toRelayedAck(origin.msg, 'r1', { fromPeerId: 'r1', status: 'delivered' }));
            expect(await origin.accept(toRelayedNack(origin.msg, 'r2', 'r2'))).toBe('committed');

            expect(toAcknowledgements(origin.facts).at(-1)).toEqual({
                confirmed: ['r1'],
                unconfirmed: [],
                outside: ['r2'],
                confirmedHops: ['r1'],
                complete: true
            });
        });
    });
});

// The granted-rtc-ordered-relay shape: the relay is the origin's one next hop and no recipient of the receipt.
describe('a relay\'s own hop-end at the origin, from a relay outside the audience', () => {
    const RELAY_HOP_END: OwnAck = { fromPeerId: 'relay', status: 'subtree-complete' };

    it('admits it, and the one fact it causes names the hop confirmed with the receipt class unchanged', async () => {
        const origin = await createOriginFixture('relay-hop-end');
        await origin.accept(toRelayedAck(origin.msg, 'r1'));

        expect(await origin.accept(toRelayedAck(origin.msg, 'relay', RELAY_HOP_END))).toBe('committed');

        expect(toAcknowledgements(origin.facts)).toEqual([
            { confirmed: ['r1'], unconfirmed: ['r2'], outside: [], confirmedHops: [], complete: false },
            { confirmed: ['r1'], unconfirmed: ['r2'], outside: [], confirmedHops: ['relay'], complete: false }
        ]);
    });

    it('admits it after the receipt completed, and the one fact it causes names the hop confirmed', async () => {
        const origin = await createOriginFixture('relay-hop-end-late');
        await origin.accept(toRelayedAck(origin.msg, 'r1'));
        await origin.accept(toRelayedAck(origin.msg, 'r2'));

        expect(await origin.accept(toRelayedAck(origin.msg, 'relay', RELAY_HOP_END))).toBe('committed');

        expect(toAcknowledgements(origin.facts).slice(-2)).toEqual([
            { confirmed: ['r1', 'r2'], unconfirmed: [], outside: [], confirmedHops: [], complete: true },
            { confirmed: ['r1', 'r2'], unconfirmed: [], outside: [], confirmedHops: ['relay'], complete: true }
        ]);
    });

    it('states no fact for an exact repeat of a counted ACK, which moves neither a class nor the hop view', async () => {
        const origin = await createOriginFixture('counted-ack-repeat');
        await origin.accept(toRelayedAck(origin.msg, 'r1'));
        const stated = origin.facts.length;

        expect((await origin.admit(toRelayedAck(origin.msg, 'r1'))).kind).toBe('duplicate');

        expect(origin.facts).toHaveLength(stated);
    });

    it('refuses a hop-end from a peer that is no next hop of the message', async () => {
        const origin = await createOriginFixture('forged-hop-end');

        expect(await origin.accept(toRelayedAck(origin.msg, 'x', { fromPeerId: 'x', status: 'subtree-complete' })))
            .toBe('AL acknowledgement confirms no peer of the pending outbound receipt');
        expect(origin.facts).toEqual([]);
    });
});

describe('a next hop\'s own hop-end at the origin under `hop`, after its counted ACK', () => {
    const HOP_TRACKING: ALOutboundAckTrackingPlan = {
        ...RECEIVER_TRACKING,
        expectedPeerIds: ['n1', 'n2'],
        nextHopPeerIds: ['n1', 'n2'],
        mode: 'hop'
    };

    it('admits it for the hop view and states no fact, since the hop lists it would state are the classes, which did not move', async () => {
        const origin = await createOriginFixture('hop-end-after-counted-ack', HOP_TRACKING);
        expect(await origin.accept(toRelayedAck(origin.msg, 'n1', { fromPeerId: 'n1', status: 'accepted' }))).toBe('committed');
        const stated = origin.facts.length;

        expect(await origin.accept(toRelayedAck(origin.msg, 'n1', { fromPeerId: 'n1', status: 'subtree-complete' }))).toBe('committed');

        expect(stated).toBe(1);
        expect(origin.facts).toHaveLength(stated);
    });
});

describe('a before-entry NACK at the origin', () => {
    it('records the recipient outside the audience as a not-subscribed NACK does, without ending the receipt', async () => {
        const origin = await createOriginFixture('before-entry-recorded');

        expect(await origin.accept(toBeforeEntryNack(origin.msg, 'r2'))).toBe('committed');

        expect(toAcknowledgements(origin.facts)).toEqual([{ confirmed: [], unconfirmed: ['r1'], outside: ['r2'], confirmedHops: [], complete: false }]);
        expect(origin.facts.map((fact) => fact.kind)).toEqual(['acknowledgement']);
    });

    it('ignores a repeated before-entry NACK, and one for a recipient already recorded outside by a not-subscribed NACK', async () => {
        const origin = await createOriginFixture('before-entry-repeated');
        await origin.accept(toBeforeEntryNack(origin.msg, 'r2'));
        await origin.accept(toRelayedNack(origin.msg, 'r1'));

        expect([
            await origin.accept(toBeforeEntryNack(origin.msg, 'r2')),
            await origin.accept(toBeforeEntryNack(origin.msg, 'r1'))
        ]).toEqual([
            'AL control was already admitted; AL before-entry NACK names no recipient the receipt still owes',
            'AL before-entry NACK names no recipient the receipt still owes'
        ]);
        expect(toAcknowledgements(origin.facts).at(-1)?.outside).toEqual(['r1', 'r2']);
    });

    it('refuses a before-entry NACK naming a recipient the receipt never expected', async () => {
        const origin = await createOriginFixture('before-entry-unknown');

        expect(await origin.accept(toBeforeEntryNack(origin.msg, 'stranger')))
            .toContain('AL before-entry NACK names no recipient the receipt still owes');
        expect(origin.facts).toEqual([]);
    });
});

describe('a gap NACK on a track the server relays to the audience it admitted (P2)', () => {
    /** Sequence 3 of the owner's track, relayed with no receipt to the audience a server admitted: `b` alone. */
    async function createRelayedTrack(): Promise<{ readonly msg: ALMessage; accept(control: ALMessage): Promise<string>; }> {
        const runtime = createDefaultOutboundTestRuntime({
            sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true }),
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
                admittedAudience: ['b']
            })
        });
        const msg: ALMessage = { ...createOutboundMessage('relayed-track'), ordering: { orderingKey: 'game-1', epoch: 1, seq: 3 } };
        await enqueueOutboundOrThrow(runtime, msg);
        return {
            msg,
            accept: async (control) => {
                const result = await runtime.acceptControlMessage(control, 'peer');
                return result.kind === 'rejected' ? result.reason : result.kind;
            }
        };
    }

    function toGapNack(msg: ALMessage, fromPeerId: string): ALMessage {
        return newALNackControlMessage(
            { v: 4, msgId: `gap-${fromPeerId}`, ts: Date.now(), senderId: fromPeerId, traceId: 'trace-relayed-track' },
            toTestALNackPayload({
                msgId: msg.id.msgId,
                fromPeerId,
                toPeerId: 'self',
                logicalRecipientPeerId: fromPeerId,
                reason: 'gap',
                observedAtEpochMs: Date.now(),
                orderingKey: 'game-1:self:1',
                expectedSeq: 2,
                missingRanges: [{ from: 2, to: 2 }]
            })
        );
    }

    it('admits the gap NACK of a session inside the admitted audience as it admits an expected repair peer', async () => {
        const origin = await createRelayedTrack();

        expect(await origin.accept(toGapNack(origin.msg, 'b'))).toBe('committed');
    });

    it('refuses the gap NACK of a session outside the admitted audience', async () => {
        const origin = await createRelayedTrack();

        expect(await origin.accept(toGapNack(origin.msg, 'c'))).toBe('AL repair sender has no retained outbound obligation');
    });
});

describe('the repair hint a gap request raises', () => {
    const gap = { orderingKey: 'track', expectedSeq: 2, missingRanges: [{ from: 2, to: 2 }] };

    it('carries the gap request number of the NACK that raised it', () => {
        const nack = toTestALNackPayload({ msgId: 'm', fromPeerId: 'b', toPeerId: 'a', reason: 'gap', ...gap, gapRequestNumber: 3 });

        expect(toALOutboundControlRepairHint({ type: 'nack', payload: nack })).toMatchObject({ gapRequestNumber: 3 });
    });

    it('is one hint for a gap NACK and the repair request sent with it', () => {
        const nack = toTestALNackPayload({ msgId: 'm', fromPeerId: 'b', toPeerId: 'a', reason: 'gap', ...gap });
        const repair = {
            msgId: 'm',
            fromPeerId: 'b',
            toPeerId: 'a',
            reason: 'missing-seq' as const,
            observedAtEpochMs: 1,
            ...gap,
            gapRequestNumber: 1
        };

        expect(toALOutboundControlRepairHint({ type: 'nack', payload: nack }))
            .toEqual(toALOutboundControlRepairHint({ type: 'repair', payload: repair }));
        expect(toALOutboundControlRepairHint({ type: 'repair', payload: repair })).toMatchObject({ gapRequestNumber: 1 });
    });

    it('carries no number on the hint of a retransmit request', () => {
        const repair = { msgId: 'm', fromPeerId: 'b', toPeerId: 'a', reason: 'retransmit' as const, observedAtEpochMs: 1, missingRanges: [] };

        expect(toALOutboundControlRepairHint({ type: 'repair', payload: repair })).not.toHaveProperty('gapRequestNumber');
    });
});

describe('the end of the message a control admission writes', () => {
    const SENT: ALStoredOutboundMessage = {
        msgId: 'ending',
        reference: {
            key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: 'ending' },
            typeId: 'AL_OUTBOUND_MESSAGE',
            scope: 'scope',
            msgId: 'ending',
            senderId: 'self',
            identity: 'ending',
            expiresAtMs: 60_000
        },
        supersedenceKey: undefined,
        unicastPeerId: null,
        orderingTrackKey: 'track',
        orderingSeq: 3,
        sentPositions: null,
        policy: {
            persist: true,
            ackTracking: RECEIVER_TRACKING,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null
        },
        creationExpiry: 'creation-expiry',
        sendEffectIds: [],
        ended: false
    };
    const OPEN: ALOutboundPendingAckSnapshot = {
        msgId: 'ending',
        mode: 'receiver',
        expectedPeerIds: ['r1', 'r2'],
        ackedPeerIds: ['r1'],
        outsideAudiencePeerIds: [],
        refusedPeers: [],
        timeoutMs: 2_000,
        maxAttempts: 3,
        attempts: 0,
        deadlineAtMs: 3_000,
        firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
    };

    function nack(reason: 'gap' | 'not-subscribed' | 'expired' | 'resync-required') {
        return toTestALNackPayload({
            msgId: 'ending',
            fromPeerId: 'r2',
            toPeerId: 'self',
            reason,
            ...(reason === 'gap' ? { orderingKey: 'track', expectedSeq: 2, missingRanges: [{ from: 2, to: 2 }] } : {})
        });
    }

    function toRead(overrides: Partial<ALControlAdmissionRead>): ALControlAdmissionRead {
        return {
            parsed: { type: 'nack', payload: nack('gap') },
            source: 'peer',
            carrier: 'rtc',
            notYetInSyncRetry: undefined,
            hopPeerIds: undefined,
            targetMsgId: 'ending',
            nowMs: 1_000,
            owner: 'self',
            messageVersion: { msgId: 'ending', version: 4 },
            sent: SENT,
            unreceiptedRepairAudience: undefined,
            isRoomRepairedRelayedGapNack: false,
            relayPeerId: undefined,
            pending: OPEN,
            history: { kind: 'nacks', values: [] },
            acknowledgements: [],
            recipientProof: 'carrier-authenticated',
            ...overrides
        };
    }

    const ack = toTestALAckPayload({ ackedMsgId: 'ending', fromPeerId: 'r2', toPeerId: 'self' });
    const ENDS = [{ kind: 'end-sent-message', stored: SENT }];

    // Each case states the facts the commit states and the end it writes, so the two statements of the terminal
    // conditions cannot drift apart unseen.
    it.each(
        [
            {
                name: 'an ACK that completes the receipt (set, complete)',
                read: { parsed: { type: 'ack', payload: ack }, history: { kind: 'acks', values: [] } },
                facts: ['acknowledgement:complete'],
                end: ENDS
            },
            {
                name: 'a terminal NACK that leaves the receipt owing nobody but its refuser (set, refused)',
                read: { parsed: { type: 'nack', payload: nack('expired') } },
                facts: ['acknowledgement:open', 'receipt-exhausted'],
                end: ENDS
            },
            {
                name: 'a relay rejection',
                read: { parsed: { type: 'nack', payload: nack('resync-required') }, pending: undefined },
                facts: ['relay-rejected'],
                end: ENDS
            },
            {
                name: 'an ACK that leaves the receipt open (set, incomplete)',
                read: {
                    parsed: { type: 'ack', payload: ack },
                    history: { kind: 'acks', values: [] },
                    pending: { ...OPEN, ackedPeerIds: [], expectedPeerIds: ['r1', 'r2', 'r3'] }
                },
                facts: ['acknowledgement:open'],
                end: []
            },
            {
                name: 'an ACK with no receipt to move (remove, without a receipt)',
                read: { parsed: { type: 'ack', payload: ack }, history: { kind: 'acks', values: [] }, pending: undefined },
                facts: [],
                end: []
            },
            { name: 'a gap NACK', read: {}, facts: [], end: [] },
            {
                name: 'an outside-audience NACK that leaves the receipt open',
                read: { parsed: { type: 'nack', payload: nack('not-subscribed') }, pending: { ...OPEN, ackedPeerIds: [] } },
                facts: ['acknowledgement:open'],
                end: []
            },
            {
                name: 'a terminal NACK while the receipt owes another recipient (set, the refusal recorded)',
                read: { parsed: { type: 'nack', payload: nack('expired') }, pending: { ...OPEN, ackedPeerIds: [] } },
                facts: ['acknowledgement:open'],
                end: []
            },
            {
                name: 'an ACK that leaves the receipt owing nobody but a peer that refused (set, refused)',
                read: {
                    parsed: { type: 'ack', payload: toTestALAckPayload({ ackedMsgId: 'ending', fromPeerId: 'r1', toPeerId: 'self' }) },
                    history: { kind: 'acks', values: [] },
                    pending: { ...OPEN, ackedPeerIds: [], refusedPeers: [{ peerId: 'r2', reason: 'expired' }] }
                },
                facts: ['acknowledgement:open', 'receipt-exhausted'],
                end: ENDS
            },
            {
                name: 'an outside-audience NACK that leaves the receipt owing nobody but a peer that refused (set, refused)',
                read: {
                    parsed: { type: 'nack', payload: nack('not-subscribed') },
                    pending: { ...OPEN, ackedPeerIds: [], expectedPeerIds: ['r1', 'r2'], refusedPeers: [{ peerId: 'r1', reason: 'stale' }] }
                },
                facts: ['acknowledgement:open', 'receipt-exhausted'],
                end: ENDS
            },
            {
                name: 'the trusted server\'s terminal NACK while the receipt owes another recipient (remove)',
                read: {
                    parsed: { type: 'nack', payload: nack('expired') },
                    source: 'trusted-server',
                    pending: { ...OPEN, ackedPeerIds: [] }
                },
                facts: ['acknowledgement:open', 'receipt-exhausted'],
                end: ENDS
            },
            {
                name: 'a terminal NACK on a send with no receipt',
                read: { parsed: { type: 'nack', payload: nack('expired') }, pending: undefined },
                facts: [],
                end: []
            },
            {
                name: 'a terminal NACK for a message that has already ended',
                read: { parsed: { type: 'nack', payload: nack('expired') }, sent: { ...SENT, ended: true } },
                facts: ['acknowledgement:open', 'receipt-exhausted'],
                end: []
            }
        ] as const
    )('$name: states $facts and ends the message with $end.length mutations', ({ read, facts, end }) => {
        const candidate = computeALOutboundControlAdmission(
            toRead(read as Partial<ALControlAdmissionRead>),
            normalizeALRuntimeStoreRetention()
        );

        expect(
            toALOutboundControlSettlements(candidate, 'trace').map((fact) =>
                fact.kind === 'acknowledgement' ? `acknowledgement:${fact.complete ? 'complete' : 'open'}` : fact.kind
            )
        ).toEqual(facts);
        expect(candidate.messageEnd).toEqual(end);
        if (end.length > 0) {
            expect(candidate.removeRepairAttempt).toBe(true);
        }
    });
});

describe('a terminal NACK while its receipt owes another recipient', () => {
    const WAIT: ALOutboundFirstHopWaitSnapshot = {
        msgId: 'owed',
        timeoutMs: 2_000,
        maxAttempts: 3,
        attempts: 0,
        deadlineAtMs: 3_000,
        attemptIdentity: 'initial',
        phase: 'immediate'
    };
    const SENT: ALStoredOutboundMessage = {
        msgId: 'owed',
        reference: {
            key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: 'owed' },
            typeId: 'AL_OUTBOUND_MESSAGE',
            scope: 'scope',
            msgId: 'owed',
            senderId: 'self',
            identity: 'owed',
            expiresAtMs: 60_000
        },
        supersedenceKey: undefined,
        unicastPeerId: null,
        orderingTrackKey: null,
        orderingSeq: null,
        sentPositions: null,
        policy: { persist: true, ackTracking: RECEIVER_TRACKING, retryTracking: null, repairTracking: null, supersedenceTracking: null, fallbackCarrier: null },
        creationExpiry: 'creation-expiry',
        sendEffectIds: [],
        ended: false
    };

    it('records the refusal and leaves the receipt\'s timer, the repair attempt, the first-hop wait and the message as they are', () => {
        const candidate = computeALOutboundControlAdmission({
            parsed: { type: 'nack', payload: toTestALNackPayload({ msgId: 'owed', fromPeerId: 'r1', toPeerId: 'self', reason: 'stale' }) },
            source: 'peer',
            carrier: 'rtc',
            notYetInSyncRetry: undefined,
            hopPeerIds: undefined,
            targetMsgId: 'owed',
            nowMs: 1_000,
            owner: 'self',
            messageVersion: { msgId: 'owed', version: 4 },
            sent: SENT,
            unreceiptedRepairAudience: undefined,
            isRoomRepairedRelayedGapNack: false,
            relayPeerId: undefined,
            pending: { ...toReceipt('receiver', []), msgId: 'owed', expectedPeerIds: ['r1', 'r2'] },
            firstHopWait: WAIT,
            history: { kind: 'nacks', values: [] },
            acknowledgements: [],
            recipientProof: 'carrier-authenticated'
        }, normalizeALRuntimeStoreRetention());

        expect(candidate).toMatchObject({
            pending: { kind: 'set', value: { refusedPeers: [{ peerId: 'r1', reason: 'stale' }] } },
            removeRepairAttempt: false,
            removeFirstHopWait: false,
            endedTimeoutEffectIds: [],
            messageEnd: []
        });
        expect(candidate.history).toEqual({ kind: 'nacks', values: [expect.objectContaining({ fromPeerId: 'r1', reason: 'stale' })] });
        expect(toALOutboundControlSettlements(candidate, 'trace')).toEqual([
            expect.objectContaining({ kind: 'acknowledgement', unconfirmedRecipientPeerIds: ['r2'], complete: false })
        ]);
    });

    it('ends nothing on a terminal NACK that is not its recipient\'s own word, though the recipient it names is the last one owed', () => {
        const candidate = computeALOutboundControlAdmission({
            parsed: {
                type: 'nack',
                payload: toTestALNackPayload({ msgId: 'owed', fromPeerId: 'r1', toPeerId: 'self', logicalRecipientPeerId: 'r2', reason: 'stale' })
            },
            source: 'peer',
            carrier: 'rtc',
            notYetInSyncRetry: undefined,
            hopPeerIds: undefined,
            targetMsgId: 'owed',
            nowMs: 1_000,
            owner: 'self',
            messageVersion: { msgId: 'owed', version: 4 },
            sent: SENT,
            unreceiptedRepairAudience: undefined,
            isRoomRepairedRelayedGapNack: false,
            relayPeerId: undefined,
            pending: { ...toReceipt('receiver', ['r1']), msgId: 'owed', expectedPeerIds: ['r1', 'r2'] },
            firstHopWait: WAIT,
            history: { kind: 'nacks', values: [] },
            acknowledgements: [],
            recipientProof: 'carrier-authenticated'
        }, normalizeALRuntimeStoreRetention());

        expect(candidate).toMatchObject({ pending: { kind: 'unchanged' }, removeRepairAttempt: false, messageEnd: [] });
        expect(toALOutboundControlSettlements(candidate, 'trace')).toEqual([]);
    });

    it('moves a refused recipient outside the audience on its later not-subscribed answer, which completes the receipt', () => {
        const candidate = computeALOutboundControlAdmission({
            parsed: {
                type: 'nack',
                payload: toTestALNackPayload({ msgId: 'owed', fromPeerId: 'r2', toPeerId: 'self', reason: 'not-subscribed' })
            },
            source: 'peer',
            carrier: 'rtc',
            notYetInSyncRetry: undefined,
            hopPeerIds: undefined,
            targetMsgId: 'owed',
            nowMs: 1_000,
            owner: 'self',
            messageVersion: { msgId: 'owed', version: 4 },
            sent: SENT,
            unreceiptedRepairAudience: undefined,
            isRoomRepairedRelayedGapNack: false,
            relayPeerId: undefined,
            pending: {
                ...toReceipt('receiver', ['r1']),
                msgId: 'owed',
                expectedPeerIds: ['r1', 'r2'],
                refusedPeers: [{ peerId: 'r2', reason: 'stale' }]
            },
            firstHopWait: WAIT,
            history: { kind: 'nacks', values: [] },
            acknowledgements: [],
            recipientProof: 'carrier-authenticated'
        }, normalizeALRuntimeStoreRetention());

        expect(candidate.pending).toEqual({
            kind: 'set',
            value: expect.objectContaining({ ackedPeerIds: ['r1'], outsideAudiencePeerIds: ['r2'], refusedPeers: [] })
        });
        expect(toALOutboundControlSettlements(candidate, 'trace')).toEqual([
            expect.objectContaining({ kind: 'acknowledgement', complete: true, outsideAudienceRecipientPeerIds: ['r2'] })
        ]);
    });
});

describe('an outside-audience answer for a recipient that refused, under `receiver`', () => {
    const SENT: ALStoredOutboundMessage = {
        msgId: 'm',
        reference: {
            key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: 'm' },
            typeId: 'AL_OUTBOUND_MESSAGE',
            scope: 'scope',
            msgId: 'm',
            senderId: 'self',
            identity: 'm',
            expiresAtMs: 60_000
        },
        supersedenceKey: undefined,
        unicastPeerId: null,
        orderingTrackKey: null,
        orderingSeq: null,
        sentPositions: null,
        policy: {
            persist: true,
            ackTracking: { ...RECEIVER_TRACKING, expectedPeerIds: ['a', 'b', 'c'], nextHopPeerIds: ['a', 'b'] },
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null
        },
        creationExpiry: 'creation-expiry',
        sendEffectIds: [],
        ended: false
    };
    /** `a` confirmed, `b` refused with `stale`, `c` still owed. */
    const REFUSED_B: ALOutboundPendingAckSnapshot = {
        ...toReceipt('receiver', ['a']),
        refusedPeers: [{ peerId: 'b', reason: 'stale' }]
    };

    function admit(parsed: ALControlAdmissionRead['parsed']) {
        const candidate = computeALOutboundControlAdmission({
            parsed,
            source: 'peer',
            carrier: 'rtc',
            notYetInSyncRetry: undefined,
            hopPeerIds: undefined,
            targetMsgId: 'm',
            nowMs: 1_000,
            owner: 'self',
            messageVersion: { msgId: 'm', version: 4 },
            sent: SENT,
            unreceiptedRepairAudience: undefined,
            isRoomRepairedRelayedGapNack: false,
            relayPeerId: undefined,
            pending: REFUSED_B,
            history: parsed.type === 'ack' ? { kind: 'acks', values: [] } : { kind: 'nacks', values: [] },
            acknowledgements: [],
            recipientProof: 'carrier-authenticated'
        }, normalizeALRuntimeStoreRetention());
        return { candidate, issues: validateALOutboundControlAdmission(candidate) };
    }

    function hopEndOfB(fromPeerId: string) {
        return {
            type: 'ack',
            payload: toTestALAckPayload({
                ackedMsgId: 'm',
                fromPeerId,
                toPeerId: 'self',
                logicalRecipientPeerId: 'b',
                status: 'subtree-complete-not-subscribed'
            })
        } as const;
    }

    const B_OUTSIDE = expect.objectContaining({ ackedPeerIds: ['a'], outsideAudiencePeerIds: ['b'], refusedPeers: [] });

    it.each(
        [
            { name: 'its own hop-end that confirms nobody', parsed: hopEndOfB('b') },
            { name: 'its hop-end forwarded by relay `a`', parsed: hopEndOfB('a') },
            {
                name: 'its explicit not-subscribed NACK',
                parsed: {
                    type: 'nack',
                    payload: toTestALNackPayload({ msgId: 'm', fromPeerId: 'b', toPeerId: 'self', reason: 'not-subscribed' })
                }
            }
        ] as const
    )('$name is admitted and moves it outside, taking its refusal out', ({ parsed }) => {
        const { candidate, issues } = admit(parsed);

        expect(issues).toEqual([]);
        expect(candidate.pending).toEqual({ kind: 'set', value: B_OUTSIDE });
        expect(toALOutboundControlSettlements(candidate, 'trace')).toEqual([
            expect.objectContaining({
                kind: 'acknowledgement',
                unconfirmedRecipientPeerIds: ['c'],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: ['b'],
                complete: false
            })
        ]);
    });
});

describe('the refusals that end an unconfirmed receipt', () => {
    const A_STALE = { peerId: 'a', reason: 'stale' } as const;
    /** `b` confirmed and `a` refused with `stale`, `c` still owed. */
    const REFUSED_A: ALOutboundPendingAckSnapshot = { ...toReceipt('receiver', ['b']), refusedPeers: [A_STALE] };

    function nackFrom(fromPeerId: string, logicalRecipientPeerId = fromPeerId) {
        return {
            type: 'nack',
            payload: toTestALNackPayload({ msgId: 'm', fromPeerId, toPeerId: 'self', logicalRecipientPeerId, reason: 'expired' })
        } as const;
    }

    it('names every refusal the receipt holds, in the order admitted, whatever control ended it', () => {
        const twoRefused = { ...REFUSED_A, refusedPeers: [A_STALE, { peerId: 'c', reason: 'expired' }] } as const;
        const ack = { type: 'ack', payload: toTestALAckPayload({ ackedMsgId: 'm', fromPeerId: 'b', toPeerId: 'self' }) } as const;

        expect(toALOutboundEndingRefusals({ control: nackFrom('c'), source: 'peer' }, twoRefused)).toEqual(twoRefused.refusedPeers);
        expect(toALOutboundEndingRefusals({ control: ack, source: 'peer' }, twoRefused)).toEqual(twoRefused.refusedPeers);
    });

    it('names the trusted server on its terminal NACK, which ends the whole send, whatever peer refused before it', () => {
        expect(toALOutboundEndingRefusals({ control: nackFrom('server'), source: 'trusted-server' }, REFUSED_A))
            .toEqual([{ peerId: 'server', reason: 'expired' }]);
    });

    it('names the arriving NACK on a receipt whose every recipient is outside the audience, which holds no refusal', () => {
        const allOutside = { ...REFUSED_A, ackedPeerIds: [], outsideAudiencePeerIds: ['a', 'b', 'c'], refusedPeers: [] };

        expect(toALOutboundEndingRefusals({ control: nackFrom('a'), source: 'peer' }, allOutside))
            .toEqual([{ peerId: 'a', reason: 'expired' }]);
    });
});

describe('the receipt row a peer\'s terminal NACK leaves', () => {
    function refusal(fromPeerId: string, reason: 'expired' | 'stale', logicalRecipientPeerId = fromPeerId) {
        return toTestALNackPayload({ msgId: 'm', fromPeerId, toPeerId: 'self', logicalRecipientPeerId, reason });
    }

    it('records a recipient\'s own refusal under every mode while the receipt owes it', () => {
        for (const mode of ['receiver', 'leader', 'hop', 'subtree'] as const) {
            expect(computeALOutboundPeerRefusalWrite(toReceipt(mode, []), refusal('b', 'expired'))).toEqual({
                kind: 'set',
                value: { ...toReceipt(mode, []), refusedPeers: [{ peerId: 'b', reason: 'expired' }] }
            });
        }
    });

    it('records nobody\'s refusal for a terminal NACK that is not its recipient\'s own word, neither the recipient it names nor its sender', () => {
        const receipt = { ...toReceipt('receiver', ['a', 'c']), expectedPeerIds: ['a', 'b', 'c', 'relay'] };

        expect(computeALOutboundPeerRefusalWrite(receipt, refusal('relay', 'expired', 'b'))).toEqual({ kind: 'unchanged' });
    });

    it('records nobody\'s refusal for a confirmed peer, one outside, one not counted, or one already refused, removing a receipt that owes nobody and leaving one that owes another', () => {
        const receipt = { ...toReceipt('receiver', ['a']), outsideAudiencePeerIds: ['c'], refusedPeers: [{ peerId: 'b', reason: 'stale' }] } as const;

        for (const nack of [refusal('a', 'expired'), refusal('c', 'stale'), refusal('d', 'expired'), refusal('b', 'expired')]) {
            expect(computeALOutboundPeerRefusalWrite(receipt, nack)).toEqual({ kind: 'remove' });
        }
        const owing = { ...receipt, expectedPeerIds: ['a', 'b', 'c', 'e'] };
        for (const nack of [refusal('a', 'expired'), refusal('c', 'stale'), refusal('d', 'expired'), refusal('b', 'expired')]) {
            expect(computeALOutboundPeerRefusalWrite(owing, nack)).toEqual({ kind: 'unchanged' });
        }
    });
});

/** A receipt of `a`, `b` and `c` with the given peers confirmed. */
function toReceipt(mode: ALOutboundPendingAckSnapshot['mode'], ackedPeerIds: readonly string[]): ALOutboundPendingAckSnapshot {
    return {
        msgId: 'm',
        mode,
        expectedPeerIds: ['a', 'b', 'c'],
        ackedPeerIds,
        outsideAudiencePeerIds: [],
        refusedPeers: [],
        timeoutMs: 2_000,
        maxAttempts: 3,
        attempts: 0,
        deadlineAtMs: 3_000,
        firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
    };
}

describe('a not-yet-in-sync NACK while the sender waits on its first hop', () => {
    const WAIT: ALOutboundFirstHopWaitSnapshot = {
        msgId: 'held',
        timeoutMs: 2_000,
        maxAttempts: 3,
        attempts: 0,
        deadlineAtMs: 3_000,
        attemptIdentity: 'initial',
        phase: 'immediate'
    };
    const SENT: ALStoredOutboundMessage = {
        msgId: 'held',
        reference: {
            key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: 'held' },
            typeId: 'AL_OUTBOUND_MESSAGE',
            scope: 'scope',
            msgId: 'held',
            senderId: 'self',
            identity: 'held',
            expiresAtMs: 60_000
        },
        supersedenceKey: undefined,
        unicastPeerId: null,
        orderingTrackKey: null,
        orderingSeq: null,
        sentPositions: null,
        policy: { persist: true, ackTracking: null, retryTracking: null, repairTracking: null, supersedenceTracking: null, fallbackCarrier: null },
        creationExpiry: 'creation-expiry',
        sendEffectIds: [],
        ended: false
    };

    function toRead(source: ALControlAdmissionRead['source']): ALControlAdmissionRead {
        return {
            parsed: {
                type: 'nack',
                payload: toTestALNackPayload({ msgId: 'held', fromPeerId: 'server', toPeerId: 'self', reason: 'not-yet-in-sync' })
            },
            source,
            carrier: 'ws',
            notYetInSyncRetry: undefined,
            hopPeerIds: ['server'],
            targetMsgId: 'held',
            nowMs: 1_000,
            owner: 'self',
            messageVersion: { msgId: 'held', version: 4 },
            sent: SENT,
            unreceiptedRepairAudience: undefined,
            isRoomRepairedRelayedGapNack: false,
            relayPeerId: undefined,
            firstHopWait: WAIT,
            history: { kind: 'nacks', values: [] },
            acknowledgements: [],
            recipientProof: 'carrier-authenticated'
        };
    }

    it('from the trusted server, the own hop, ends the wait and its timer and states and ends nothing', () => {
        const candidate = computeALOutboundControlAdmission(toRead('trusted-server'), normalizeALRuntimeStoreRetention());

        expect(candidate).toMatchObject({
            pending: { kind: 'unchanged' },
            removeFirstHopWait: true,
            endedTimeoutEffectIds: [toALOutboundFirstHopTimeoutEffectId(WAIT)],
            messageEnd: [],
            removeRepairAttempt: false
        });
        expect(toALOutboundControlSettlements(candidate, 'trace')).toEqual([]);
    });

    it('from a peer, leaves the wait and its timer as they are', () => {
        const candidate = computeALOutboundControlAdmission(toRead('peer'), normalizeALRuntimeStoreRetention());

        expect(candidate).toMatchObject({ removeFirstHopWait: false, endedTimeoutEffectIds: [], messageEnd: [] });
        expect(toALOutboundControlSettlements(candidate, 'trace')).toEqual([]);
    });
});
