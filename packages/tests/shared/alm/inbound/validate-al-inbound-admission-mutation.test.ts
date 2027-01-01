import { newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { validateALInboundAdmissionMutation } from '@shared/alm/inbound/admission/validate-al-inbound-admission-mutation.ts';
import {
    type ALInboundAdmissionMutation,
    type ALInboundAdmissionObservations,
    type ALInboundCommitBundle
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { AcksControlValue } from '@shared/alm/inbound/control/al-inbound-control-rows.ts';
import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import { describe, expect, it } from 'vitest';

const MSG_ID = 'msg-invalid-control-value';
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const SENDER_ID = 'sender-1';
const OUTSIDE_OBSERVATIONS = 'Inbound admission candidate writes outside its original observations';

function toBundle(): ALInboundCommitBundle {
    const observations: ALInboundAdmissionObservations = {
        msgId: MSG_ID,
        senderId: SENDER_ID,
        messageOwner: undefined,
        dedup: undefined,
        claim: undefined,
        ordering: undefined,
        buffered: undefined,
        deliveryProgress: undefined,
        supersedence: {},
        pendingAck: undefined,
        acks: [],
        nacks: [],
        controlOwners: undefined,
        storedMessage: undefined,
        liveIdMarker: undefined,
        firstSent: undefined
    };
    return {
        admissionExpiresAtMs: null,
        senderId: SENDER_ID,
        observations,
        mutations: [],
        durableEffects: []
    };
}

/**
 * The narrowest shape the two corruption cases below need: a stored ACK entry with its `carrier`
 * loosened to an optional plain string, so a literal that omits it or carries an unrecognised value
 * still type-checks as a fixture, while a real `AcksControlValue` cannot hold either.
 */
interface StoredAckEntryFixture {
    readonly ackedMsgId: string;
    readonly fromPeerId: string;
    readonly toPeerId: string;
    readonly originPeerId: string;
    readonly logicalRecipientPeerId: string;
    readonly status: string;
    readonly observedAtEpochMs: number;
    readonly carrier?: string;
    readonly proof: null;
}

interface AcksControlValueFixture {
    readonly kind: 'acks';
    readonly values: readonly StoredAckEntryFixture[];
}

function toAcksMutation(value: AcksControlValueFixture): ALInboundAdmissionMutation {
    return {
        kind: 'set-control-acks',
        msgId: MSG_ID,
        senderId: SENDER_ID,
        value: value as AcksControlValue,
        expireAtTimestamp: 1_000
    };
}

describe('validateALInboundAdmissionMutation invalid control value', () => {
    it('reports the typed issue, not a throw, for an acks entry with no carrier', () => {
        const mutation = toAcksMutation({
            kind: 'acks',
            values: [
                {
                    ackedMsgId: MSG_ID,
                    originPeerId: SENDER_ID,
                    logicalRecipientPeerId: 'peer-a',
                    fromPeerId: 'peer-a',
                    toPeerId: 'peer-b',
                    status: 'accepted',
                    observedAtEpochMs: 1,
                    proof: null
                }
            ]
        });

        const issues = validateALInboundAdmissionMutation(mutation, toBundle(), 'witnessed');

        expect(issues).toEqual(['Inbound admission candidate has an invalid control value']);
    });

    it('reports the typed issue, not a throw, for an acks entry with an unknown carrier', () => {
        const mutation = toAcksMutation({
            kind: 'acks',
            values: [
                {
                    ackedMsgId: MSG_ID,
                    originPeerId: SENDER_ID,
                    logicalRecipientPeerId: 'peer-a',
                    fromPeerId: 'peer-a',
                    toPeerId: 'peer-b',
                    status: 'accepted',
                    observedAtEpochMs: 1,
                    carrier: 'carrier-pigeon',
                    proof: null
                }
            ]
        });

        const issues = validateALInboundAdmissionMutation(mutation, toBundle(), 'witnessed');

        expect(issues).toEqual(['Inbound admission candidate has an invalid control value']);
    });
});

describe('validateALInboundAdmissionMutation claim', () => {
    it('refuses a claim on a key the admission did not observe', () => {
        const mutation: ALInboundAdmissionMutation = {
            kind: 'set-claim',
            claimKey: 'app/workspace/room-1/arena.intent/room/pickup-1',
            holderPeerId: SENDER_ID,
            expireAtTimestamp: 1_000
        };

        expect(validateALInboundAdmissionMutation(mutation, toBundle(), 'witnessed'))
            .toEqual(['Inbound admission candidate writes outside its original observations']);
    });

    it('accepts a claim on the key the admission observed', () => {
        const claimKey = 'app/workspace/room-1/arena.intent/room/pickup-1';
        const bundle = toBundle();
        const observed = {
            ...bundle,
            observations: { ...bundle.observations, claim: { key: claimKey, holderPeerId: undefined } }
        };

        expect(
            validateALInboundAdmissionMutation(
                { kind: 'set-claim', claimKey, holderPeerId: SENDER_ID, expireAtTimestamp: 1_000 },
                observed,
                'witnessed'
            )
        ).toEqual([]);
    });
});

describe('validateALInboundAdmissionMutation delivery progress', () => {
    const trackKey = 'chat:sender:0';
    const moved: ALInboundAdmissionMutation = {
        kind: 'set-ordering',
        trackKey,
        snapshot: { lastContiguousSeq: 5, bufferedSeqs: [], updatedAtMs: 1 }
    };
    const progress: ALInboundAdmissionMutation = {
        kind: 'set-delivery-progress',
        trackKey,
        value: { completedThrough: 5, expireAtTimestamp: 1_000 }
    };

    /** The slot of a held copy at `seq`, released. */
    function toReleasedSlot(seq: number): ALInboundAdmissionMutation {
        const msg = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', contextId: 'room', resourceId: `copy-${seq}` },
            groupRef: ROOM,
            typeId: 'chat.v1',
            resource: {},
            options: { orderingKey: 'chat', seq }
        });
        return {
            kind: 'set-buffered',
            snapshot: {
                trackKey,
                seq,
                msg,
                plan: planALMessageHandling(msg, { nowMs: msg.id.ts, selfPeerId: 'self', fromPeerId: 'sender' }),
                carrier: 'ws',
                copyCarriers: [{ carrier: 'ws', ackToPeerId: msg.id.senderId }],
                completesThrough: seq,
                delivery: { effectId: `release-${seq}`, untilMs: 1_000 }
            },
            expireAtTimestamp: 1_000
        };
    }

    /** An admission that read the track at 2 with every delivery through 2 complete, then moved it as `mutations`. */
    function toMovingBundle(mutations: readonly ALInboundAdmissionMutation[]): ALInboundCommitBundle {
        const bundle = toBundle();
        return {
            ...bundle,
            mutations,
            observations: {
                ...bundle.observations,
                ordering: {
                    trackKey,
                    snapshot: { lastContiguousSeq: 2, bufferedSeqs: [], updatedAtMs: 0 },
                    buffered: [],
                    evicted: false,
                    orderingObserver: 'addressed',
                    unreadable: false
                },
                deliveryProgress: { trackKey, value: { completedThrough: 2, expireAtTimestamp: 1_000 } }
            }
        };
    }

    it('moves the progress past a copy its admission witnessed', () => {
        expect(validateALInboundAdmissionMutation(progress, toMovingBundle([moved, progress]), 'witnessed')).toEqual([]);
    });

    it('refuses that step beside a buffered slot: an admission that retains its copy witnessed nothing', () => {
        const msg = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', contextId: 'room', resourceId: 'copy-9' },
            groupRef: ROOM,
            typeId: 'chat.v1',
            resource: {},
            options: {
                orderingKey: 'chat',
                seq: 9
            }
        });
        const plan = planALMessageHandling(msg, { nowMs: msg.id.ts, selfPeerId: 'self', fromPeerId: 'sender' });
        const slot: ALInboundAdmissionMutation = {
            kind: 'set-buffered',
            snapshot: {
                trackKey,
                seq: 9,
                msg,
                plan,
                carrier: 'rtc',
                copyCarriers: [{ carrier: 'rtc', ackToPeerId: msg.id.senderId }],
                completesThrough: 9
            },
            expireAtTimestamp: 1_000
        };

        expect(validateALInboundAdmissionMutation(progress, toMovingBundle([moved, slot, progress]), 'witnessed'))
            .toEqual(['Inbound admission candidate writes outside its original observations']);
    });

    // A look gives up the sequences it passes, so no copy of them is ever witnessed: its progress moves with no witness.
    it.each([
        { name: 'to the position before the copies it releases', completedThrough: 3, issues: [] },
        { name: 'to the position it passes', completedThrough: 5, issues: [] },
        { name: 'as it stands', completedThrough: 2, issues: [] },
        { name: 'not past the position it passes', completedThrough: 6, issues: [OUTSIDE_OBSERVATIONS] },
        { name: 'not back', completedThrough: 1, issues: [OUTSIDE_OBSERVATIONS] }
    ])('moves a look\'s progress, beside the slot it releases, $name', ({ completedThrough, issues }) => {
        const looked: ALInboundAdmissionMutation = { ...progress, value: { ...progress.value, completedThrough } };
        const bundle = toMovingBundle([moved, toReleasedSlot(4), looked]);

        expect(validateALInboundAdmissionMutation(looked, bundle, 'passed')).toEqual(issues);
    });

    /** A session's record at 4, holding the notices `[from, through]` still to tell. */
    function toToldRecord(notices: readonly (readonly [number, number])[]): ALInboundAdmissionMutation {
        const snapshot: ALSessionConversation = {
            orderingKey: 'chat',
            senderId: 'sender',
            epoch: 0,
            lastContiguousSeq: 4,
            bufferedSeqs: [],
            updatedAtMs: 1,
            gaps: [],
            arrived: [],
            notices: notices.map(([fromSeq, throughSeq]) => ({
                fromSeq,
                throughSeq,
                reason: 'gave-up' as const,
                carrier: 'ws' as const,
                message: { senderId: 'sender', msgId: 'copy' },
                telling: null
            }))
        };
        return { kind: 'set-ordering', trackKey, snapshot };
    }

    // A look that told its app of sequences moves the progress past them, its position unmoved.
    it.each([
        { name: 'past the notices it removes', notices: [], completedThrough: 3, issues: [] },
        { name: 'to the position, past what it told', notices: [], completedThrough: 4, issues: [] },
        { name: 'not past a notice the record keeps', notices: [[3, 3] as const], completedThrough: 3, issues: [OUTSIDE_OBSERVATIONS] },
        { name: 'below a notice the record keeps', notices: [[4, 4] as const], completedThrough: 3, issues: [] }
    ])('moves a look\'s progress where the position did not move, $name', ({ notices, completedThrough, issues }) => {
        const looked: ALInboundAdmissionMutation = { ...progress, value: { ...progress.value, completedThrough } };
        const bundle = toMovingBundle([toToldRecord(notices), looked]);
        const observed = {
            ...bundle.observations,
            ordering: { ...bundle.observations.ordering!, snapshot: { lastContiguousSeq: 4, bufferedSeqs: [], updatedAtMs: 0 } }
        };

        expect(validateALInboundAdmissionMutation(looked, { ...bundle, observations: observed }, 'passed'))
            .toEqual(issues);
    });

    it.each([
        { name: 'refuses a move past it', completedThrough: 4, issues: [OUTSIDE_OBSERVATIONS] },
        { name: 'keeps a move below it', completedThrough: 2, issues: [] }
    ])('with a released copy at 3 whose delivery is owed, $name', ({ completedThrough, issues }) => {
        const looked: ALInboundAdmissionMutation = { ...progress, value: { ...progress.value, completedThrough } };
        const owed = toReleasedSlot(3);
        const bundle = toMovingBundle([moved, looked]);
        const observed = {
            ...bundle.observations,
            ordering: {
                ...bundle.observations.ordering!,
                buffered: owed.kind === 'set-buffered' ? [{ ...owed.snapshot, ownerRetainUntilMs: 1_000 }] : []
            }
        };

        expect(validateALInboundAdmissionMutation(looked, { ...bundle, observations: observed }, 'passed'))
            .toEqual(issues);
    });

    it('refuses an admission the same unwitnessed step', () => {
        const looked: ALInboundAdmissionMutation = { ...progress, value: { ...progress.value, completedThrough: 3 } };

        expect(validateALInboundAdmissionMutation(looked, toMovingBundle([moved, toReleasedSlot(4), looked]), 'witnessed'))
            .toEqual([OUTSIDE_OBSERVATIONS]);
    });

    it('refuses a buffered slot whose completion reaches below its own sequence', () => {
        const msg = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', contextId: 'room', resourceId: 'copy-9' },
            groupRef: ROOM,
            typeId: 'chat.v1',
            resource: {},
            options: { orderingKey: 'chat', seq: 9 }
        });
        const plan = planALMessageHandling(msg, { nowMs: msg.id.ts, selfPeerId: 'self', fromPeerId: 'sender' });
        const toSlot = (completesThrough: number): ALInboundAdmissionMutation => ({
            kind: 'set-buffered',
            snapshot: {
                trackKey,
                seq: 9,
                msg,
                plan,
                carrier: 'rtc',
                copyCarriers: [{ carrier: 'rtc', ackToPeerId: msg.id.senderId }],
                completesThrough
            },
            expireAtTimestamp: 1_000
        });

        expect(validateALInboundAdmissionMutation(toSlot(9), toMovingBundle([toSlot(9)]), 'witnessed')).toEqual([]);
        expect(validateALInboundAdmissionMutation(toSlot(8), toMovingBundle([toSlot(8)]), 'witnessed'))
            .toEqual(['Inbound admission candidate has a buffered slot whose completion reaches below its own sequence']);
    });

    // R20 case 1: an admission marks the owner row of a held message of its sender only beside the deletion of that
    // message's slot on the track it observed.
    it('admits the owner mark of a replaced held message only beside the deletion of that message\'s slot', () => {
        const held = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: SENDER_ID,
            route: { topicId: 'chat', contextId: 'room', resourceId: 'replaced' },
            groupRef: ROOM,
            typeId: 'chat.v1',
            resource: {},
            options: { orderingKey: 'chat', seq: 4 }
        });
        const replaced = { ...held, id: { ...held.id, msgId: 'replaced' } };
        const plan = planALMessageHandling(replaced, { nowMs: replaced.id.ts, selfPeerId: 'self', fromPeerId: SENDER_ID });
        const mark = (msgId: string, senderId: string): ALInboundAdmissionMutation => ({
            kind: 'mark-msg-owner-undelivered',
            msgId,
            senderId,
            expireAtTimestamp: 1_000,
            liveIdMarkerExpireAtTimestamp: null
        });
        const toReplacingBundle = (mutations: readonly ALInboundAdmissionMutation[]): ALInboundCommitBundle => {
            const bundle = toMovingBundle(mutations);
            const slot = {
                trackKey,
                seq: 4,
                msg: replaced,
                plan,
                carrier: 'rtc' as const,
                copyCarriers: [{ carrier: 'rtc' as const, ackToPeerId: SENDER_ID }],
                completesThrough: 4,
                ownerRetainUntilMs: 1_000
            };
            return { ...bundle, observations: { ...bundle.observations, ordering: { ...bundle.observations.ordering!, buffered: [slot] } } };
        };
        const deleted: ALInboundAdmissionMutation = { kind: 'delete-buffered', trackKey, seq: 4 };
        const deletedElsewhere: ALInboundAdmissionMutation = { kind: 'delete-buffered', trackKey, seq: 5 };
        const outside = ['Inbound admission candidate writes outside its original observations'];

        expect(validateALInboundAdmissionMutation(mark('replaced', SENDER_ID), toReplacingBundle([deleted, mark('replaced', SENDER_ID)]), 'witnessed'))
            .toEqual([]);
        expect(validateALInboundAdmissionMutation(mark('replaced', SENDER_ID), toReplacingBundle([mark('replaced', SENDER_ID)]), 'witnessed'))
            .toEqual(outside);
        expect(
            validateALInboundAdmissionMutation(
                mark('another-message', SENDER_ID),
                toReplacingBundle([deleted, mark('another-message', SENDER_ID)]),
                'witnessed'
            )
        )
            .toEqual(outside);
        expect(validateALInboundAdmissionMutation(mark('replaced', SENDER_ID), toReplacingBundle([deletedElsewhere, mark('replaced', SENDER_ID)]), 'witnessed'))
            .toEqual(outside);
        expect(
            validateALInboundAdmissionMutation(
                mark('replaced', 'another-sender'),
                toReplacingBundle([deleted, mark('replaced', 'another-sender')]),
                'witnessed'
            )
        )
            .toEqual(outside);
    });
});
