import { newALMulticastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    decodeALControlMessage,
    type ALAckPayload,
    type ALAckStatus,
    type ALNackPayload,
    type ALParsedControlMessage,
    type ALPendingAckSnapshot
} from '@shared/al-contracts/al-control.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT, AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createDefaultInMemoryALInboundRuntimeStores, createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { isALRelayedNackReason, type ALRelayedNackReason } from '@shared/alm/delivery/is-al-relayed-nack-reason.ts';
import {
    computeALInboundAdmission,
    computeALInboundBufferedRelease
} from '@shared/alm/inbound/admission/compute-al-inbound-admission.ts';
import { validateALInboundCommitBundle } from '@shared/alm/inbound/admission/validate-al-inbound-commit-bundle.ts';
import type {
    ALInboundAdmissionStore,
    ALInboundCommitBundle,
    ALInboundPlanner
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALInboundMessageKey, toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALInboundMessageRuntime, ALVolatileInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundOrderedDelivery } from '@shared/alm/inbound/al-inbound-ordered-delivery.ts';
import type { ALInboundBufferedCopyCarrier } from '@shared/alm/inbound/al-inbound-ordering-validation.ts';
import {
    computeALInboundBufferedReleasePlanningObservations,
    computeALInboundPlanningObservations
} from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { toALInboundMessageOwnerKey } from '@shared/alm/inbound/al-inbound-source-validation.ts';
import {
    computeALInboundControlAdmission,
    toALInboundControlCommitBundle
} from '@shared/alm/inbound/control/compute-al-inbound-control-admission.ts';
import {
    computeALInboundNackAdmission,
    toALInboundNackCommitBundle
} from '@shared/alm/inbound/control/compute-al-inbound-nack-admission.ts';
import { readALInboundEffectFacts } from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import { resolveALInboundRetriedCopyNextHopPeerIds } from '@shared/alm/inbound/retried-copy/compute-al-inbound-copy-changes.ts';
import { toRtcPublicationHandlingPlan, toRtcRoomSnapshotHandlingPlan } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    signTestALReceiptControl,
    toTestALAckPayload,
    toTestALNackPayload,
    toTestSignatureProof
} from '../../../al-control-test-payloads.ts';
import { createAvailablePublicationCryptoFixture } from '../../signature/publication-crypto-fixtures.ts';
import {
    createInboundTestBackendStores,
    createInboundTestMessage,
    createInboundTestOrderedDelivery,
    INBOUND_TEST_EFFECT_PREPARATION,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    planInboundTestMessage
} from '../inbound-runtime-test-fixture.ts';
import { readInboundTestMessageOwner } from '../read-inbound-test-message-owner.ts';

const SOURCES: Readonly<Record<ALDeliveryCarrier, ALInboundMessageRuntime.Source>> = {
    rtc: { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID },
    ws: { kind: 'ws-client', peerId: INBOUND_TEST_SENDER_PEER_ID, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } }
};
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
/** Two downstream peers, so the relay's first admission forwards and keeps a relay row. */
const DOWNSTREAM_PEER_IDS = ['downstream-1', 'downstream-2'];

/** How the receiving peer plans a copy: a leaf of the fixture's two peers, or a relay over the RTC tree. */
interface ReceivingPeer {
    readonly planner: ALInboundPlanner;
    readonly canForward: boolean;
    /** The lane supplies `forwardRetriedCopy`, as the RTC relay's does. */
    readonly forwardsRetriedCopies: boolean;
}

const LEAF_PEER: ReceivingPeer = { planner: planInboundTestMessage, canForward: false, forwardsRetriedCopies: false };
/** A relay over the RTC tree whose accepted layout puts `childPeerIds` below it; a copy comes from its source's peer. */
function createRelayPeer(childPeerIds: readonly string[]): ReceivingPeer {
    return {
        planner: (msg, source, observations) => {
            const fromPeerId = source.kind === 'trusted-server' ? INBOUND_TEST_SENDER_PEER_ID : source.peerId;
            const peerIds = [...new Set([INBOUND_TEST_SENDER_PEER_ID, fromPeerId])];
            return planALMessageHandling(msg, {
                ...observations,
                selfPeerId: INBOUND_TEST_SELF_PEER_ID,
                fromPeerId,
                connectedPeerIds: [...peerIds, ...childPeerIds],
                groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...peerIds, ...childPeerIds],
                overlayNeighborPeerIds: [...childPeerIds]
            });
        },
        canForward: true,
        forwardsRetriedCopies: true
    };
}

const RELAY_PEER = createRelayPeer(DOWNSTREAM_PEER_IDS);

/** A frozen leaf of the sender's room, planning every copy as the room authorizes it. */
const FROZEN_LEAF_PEER: ReceivingPeer = {
    planner: (msg, _source, observations) =>
        planALMessageHandling(msg, {
            ...observations,
            selfPeerId: INBOUND_TEST_SELF_PEER_ID,
            fromPeerId: INBOUND_TEST_SENDER_PEER_ID,
            connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID],
            groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID]
        }),
    canForward: false,
    forwardsRetriedCopies: false
};

/** The relay of the sender's room that carries its RTC copies to the frozen leaf. */
const RELAY_PEER_ID = 'relay-1';

/** A frozen leaf whose RTC copies come through the relay and whose WS copies come from the sender. */
const RELAYED_FROZEN_LEAF_PEER: ReceivingPeer = {
    planner: (msg, source, observations) =>
        planALMessageHandling(msg, {
            ...observations,
            selfPeerId: INBOUND_TEST_SELF_PEER_ID,
            fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
            connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID, RELAY_PEER_ID],
            groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID, RELAY_PEER_ID]
        }),
    canForward: false,
    forwardsRetriedCopies: false
};

/** The peer on the RTC lane, which plans a room copy without its sender's next-hop hints (`web-rtc-overlay-multicast-manager.ts`). */
function toPlacedPeer(peer: ReceivingPeer): ReceivingPeer {
    return {
        ...peer,
        planner: (copy, source, observations) => peer.planner({ ...copy, forwarding: { ...copy.forwarding, nextHopPeerIds: undefined } }, source, observations)
    };
}

const RTC_FROM_RELAY: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: RELAY_PEER_ID };

/** The relay a reshape made the frozen leaf's parent, on the same carrier as the first. */
const NEW_PARENT_PEER_ID = 'relay-2';
const RTC_FROM_NEW_PARENT: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: NEW_PARENT_PEER_ID };

/** The relayed frozen leaf after a reshape: its RTC copies come through either relay. */
const RESHAPED_FROZEN_LEAF_PEER: ReceivingPeer = {
    planner: (msg, source, observations) =>
        planALMessageHandling(msg, {
            ...observations,
            selfPeerId: INBOUND_TEST_SELF_PEER_ID,
            fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
            connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID, RELAY_PEER_ID, NEW_PARENT_PEER_ID],
            groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID, RELAY_PEER_ID, NEW_PARENT_PEER_ID]
        }),
    canForward: false,
    forwardsRetriedCopies: false
};

/** The same leaf holding no active token: its RTC carrier plans a granted copy forward-not-subscribed. */
const NOT_SUBSCRIBED_OVER_RTC_PEER: ReceivingPeer = {
    planner: (msg, source, observations) => {
        const plan = FROZEN_LEAF_PEER.planner(msg, source, observations);
        return source.kind === 'rtc-peer'
            ? toRtcPublicationHandlingPlan(plan, Either.ofRight({ delivery: 'forward-not-subscribed' }), INBOUND_TEST_SENDER_PEER_ID)
            : plan;
    },
    canForward: false,
    forwardsRetriedCopies: false
};

/** The relay that no longer subscribes: it passes copies on and delivers none. */
const NOT_SUBSCRIBED_RELAY_PEER: ReceivingPeer = {
    ...RELAY_PEER,
    planner: (msg, source, observations) =>
        toRtcPublicationHandlingPlan(
            RELAY_PEER.planner(msg, source, observations),
            Either.ofRight({ delivery: 'forward-not-subscribed' }),
            INBOUND_TEST_SENDER_PEER_ID
        )
};

interface RepeatedAck {
    /** The runtime that claims the `send-control` row. */
    readonly rowCarrier: ALDeliveryCarrier;
    /** The carrier the ACK names for itself. */
    readonly carrier: ALDeliveryCarrier;
    readonly toPeerId: string;
    readonly ackedMsgId: string;
    readonly status: ALAckStatus;
}

/** A `receiver` room multicast its origin froze to this peer alone; a `seq` orders it on the sender's feed track. */
function createFrozenReceiverMessage(msgId: string, seq?: number): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: 'room.feed', resourceId: msgId, contextId: 'room' },
            groupRef: ROOM,
            typeId: 'room.feed.v1',
            resource: { text: msgId },
            options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 60_000, ...(seq === undefined ? {} : { seq }) }
        }
    );
    return {
        ...message,
        id: { ...message.id, msgId },
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 1 }
    };
}

/** An ordered message of the frozen feed that this peer relays and receives. */
function createRelayedOrderedMessage(msgId: string, seq: number, algo: 'subtree' | 'receiver'): ALMessage {
    const message = createFrozenReceiverMessage(msgId, seq);
    return {
        ...message,
        qos: { ...message.qos, ack: { algo } },
        targets: {
            mode: 'multicast',
            groupRef: ROOM,
            recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS],
            snapshotVersion: 1
        }
    };
}

/** A room message acknowledged by every logical recipient, the shape a relay forwards down the RTC tree. */
function createRelayedMessage(msgId: string): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: 'chat', resourceId: msgId, contextId: 'room' },
            groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
            typeId: 'chat.message.v1',
            resource: { text: msgId },
            options: { reliability: 'at-least-once', ack: 'all-logical-recipients', ttlMs: 60_000 }
        }
    );
    return { ...message, id: { ...message.id, msgId } };
}

/** The bundle one arrival computes over the store's current rows, read as the real admission reads it. */
async function computeArrival(
    store: ALInboundAdmissionStore,
    msg: ALMessage,
    arrival: Readonly<{
        peer: ReceivingPeer;
        carrier: ALDeliveryCarrier;
        source?: ALInboundMessageRuntime.Source;
        recordedParentPresent?: boolean;
        heldRouteServedPeerIds?: readonly string[];
    }>
): Promise<ALInboundCommitBundle> {
    const { peer } = arrival;
    const source = arrival.source ?? SOURCES[arrival.carrier];
    const nowMs = Date.now();
    const read = await store.readIncomingMessage({
        selfPeerId: INBOUND_TEST_SELF_PEER_ID,
        orderingObserver: 'addressed',
        msg,
        source,
        nowMs,
        prePlan: peer.planner(msg, source, { nowMs, copy: 'arriving' })
    });
    const plan = peer.planner(msg, source, computeALInboundPlanningObservations(read));
    const facts = readALInboundEffectFacts(nowMs, INBOUND_TEST_EFFECT_PREPARATION, () => AL_GAP_NACK_RELAY_HOP_LIMIT);
    return computeALInboundAdmission({
        read,
        plan,
        facts,
        canForward: peer.canForward,
        recordedParentPresent: arrival.recordedParentPresent ?? true,
        gapRenewalStretch: 1,
        retriedCopyNextHopPeerIds: peer.forwardsRetriedCopies
            ? resolveALInboundRetriedCopyNextHopPeerIds(read.prePlan, arrival.heldRouteServedPeerIds)
            : []
    });
}

/** Commits the first copy's admission, then computes what the second copy's would commit. */
async function computeSecondArrival(
    msg: ALMessage,
    peer: ReceivingPeer,
    carriers: readonly [first: ALDeliveryCarrier, second: ALDeliveryCarrier]
): Promise<ALInboundCommitBundle> {
    return await computeRetriedArrival(msg, msg, { peer, carriers });
}

/** Commits the first copy's admission, then computes what a later copy of the same message would commit. */
async function computeRetriedArrival(
    first: ALMessage,
    retried: ALMessage,
    arrival: Readonly<{ peer: ReceivingPeer; carriers: readonly [first: ALDeliveryCarrier, second: ALDeliveryCarrier]; }>
): Promise<ALInboundCommitBundle> {
    const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
    const { peer, carriers } = arrival;
    const firstBundle = await computeArrival(admissionStore, first, { peer, carrier: carriers[0] });
    expect(await admissionStore.commitBundle(firstBundle)).toBe('committed');
    return await computeArrival(admissionStore, retried, { peer, carrier: carriers[1] });
}

/** Commits the relay's first copy over RTC, releases its stored envelope as the lane's sweep does, then plans `copy`. */
async function computeCopyWithoutEnvelope(first: ALMessage, copy: ALMessage): Promise<ALInboundCommitBundle> {
    const { backend, stores } = createInboundTestBackendStores({
        namespace: 'inbound-duplicate-changes',
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const { admissionStore } = stores;
    expect(await admissionStore.commitBundle(await computeArrival(admissionStore, first, { peer: RELAY_PEER, carrier: 'rtc' })))
        .toBe('committed');
    const envelopeKey = toALInboundMessageKey(admissionStore.namespace, toALInboundMessageReference(first));
    expect(await backend.read(envelopeKey, (value) => value)).toBeDefined();
    await backend.write((transaction) => transaction.remove(envelopeKey));
    return await computeArrival(admissionStore, copy, { peer: RELAY_PEER, carrier: 'rtc' });
}

/** Commits the first copy over RTC, removes the record that this peer took it in, then plans `copy` over `carrier`. */
async function computeCopyWithoutOwner(first: ALMessage, copy: ALMessage, carrier: ALDeliveryCarrier): Promise<ALInboundCommitBundle> {
    const { backend, stores } = createInboundTestBackendStores({
        namespace: 'inbound-duplicate-changes',
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const { admissionStore } = stores;
    expect(await admissionStore.commitBundle(await computeArrival(admissionStore, first, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' })))
        .toBe('committed');
    const ownerKey = toALInboundMessageOwnerKey(admissionStore.namespace, first.id.msgId, first.id.senderId);
    expect(await backend.read(ownerKey, (value) => value)).toBeDefined();
    await backend.write((transaction) => transaction.remove(ownerKey));
    return await computeArrival(admissionStore, copy, { peer: FROZEN_LEAF_PEER, carrier });
}

/** The release of the buffered copy of `msg`, computed as the ordered delivery does once its predecessor was admitted. */
async function computeBufferedRelease(
    store: ALInboundAdmissionStore,
    msg: ALMessage,
    peer: ReceivingPeer
): Promise<ALInboundCommitBundle> {
    const nowMs = Date.now();
    const trackKey = toALOrderingTrackKey(msg);
    const seq = msg.ordering?.seq;
    if (trackKey === undefined || seq === undefined) {
        throw new Error('A buffered release needs an ordered message');
    }
    const read = await store.readBufferedRelease({ trackKey, seq, nowMs });
    if (read === undefined) {
        throw new Error('The buffered copy must still be retained for its release');
    }
    const plan = peer.planner(read.snapshot.msg, read.source, computeALInboundBufferedReleasePlanningObservations(read));
    const facts = readALInboundEffectFacts(nowMs, INBOUND_TEST_EFFECT_PREPARATION, () => AL_GAP_NACK_RELAY_HOP_LIMIT);
    return computeALInboundBufferedRelease({ read, plan, facts, orderingObserver: 'addressed' });
}

/** Completes each message's ordered delivery in turn, as the lane does once it handed each to the application or dropped it. */
async function completeOrderedDeliveries(
    store: ALInboundAdmissionStore,
    messages: readonly ALMessage[],
    outcome: ALInboundOrderedDelivery.Outcome
): Promise<void> {
    const orderedDelivery = createInboundTestOrderedDelivery(store, { planIncomingMessage: FROZEN_LEAF_PEER.planner });
    for (const msg of messages) {
        const readiness = await orderedDelivery.readiness(msg);
        if (readiness.kind !== 'ready' || readiness.readyThrough === undefined) {
            throw new Error(`Expected ${msg.id.msgId} ready on its track`);
        }
        expect(await orderedDelivery.complete(msg, outcome, readiness.readyThrough)).toMatchObject({ kind: 'completed' });
    }
}

function toRtcPeerSource(peerId: string): ALInboundMessageRuntime.Source {
    return { kind: 'rtc-peer', peerId };
}

/** The retried hop copy a relay's parent resends to it alone (D25). */
function toRetriedHopCopy(msg: ALMessage): ALMessage {
    return { ...msg, forwarding: { nextHopPeerIds: [INBOUND_TEST_SELF_PEER_ID] } };
}

/** A room unicast acknowledged by its addressee, relayed by this peer toward it. */
function createRelayedUnicast(msgId: string, toPeerId: string): ALMessage {
    const message = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: 'chat', resourceId: msgId, contextId: 'room' },
            toPeerId,
            typeId: 'chat.message.v1',
            resource: { text: msgId },
            options: {
                reliability: 'at-least-once',
                ack: 'all-logical-recipients',
                ttlMs: 60_000,
                groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' }
            }
        }
    );
    return { ...message, id: { ...message.id, msgId } };
}

/** The carriers each buffered-slot write of the bundle records. */
function toBufferedCopyCarriers(bundle: ALInboundCommitBundle): readonly (readonly ALInboundBufferedCopyCarrier[])[] {
    return bundle.mutations.flatMap((mutation) => mutation.kind === 'set-buffered' ? [mutation.snapshot.copyCarriers] : []);
}

function toRepeatedAcks(bundle: ALInboundCommitBundle): readonly RepeatedAck[] {
    return bundle.durableEffects.flatMap((effect): RepeatedAck[] => {
        if (effect.payload.kind !== 'send-control') {
            return [];
        }
        const control = decodeALControlMessage(effect.payload.msg).right;
        return control?.type === 'ack'
            ? [{
                rowCarrier: effect.carrier,
                carrier: control.payload.carrier,
                toPeerId: control.payload.toPeerId,
                ackedMsgId: control.payload.ackedMsgId,
                status: control.payload.status
            }]
            : [];
    });
}

describe('a duplicate on the other carrier than its first admission (D56, R-S3b-1)', () => {
    it.each([['rtc', 'ws'], ['ws', 'rtc']] as const)(
        'first admitted over %s, a copy over %s sends the own ACK again on the arrival carrier',
        async (first, second) => {
            const msg = createInboundTestMessage({ msgId: 'handed-over', acknowledged: true });

            expect(toRepeatedAcks(await computeSecondArrival(msg, LEAF_PEER, [first, second]))).toEqual([{
                rowCarrier: second,
                carrier: second,
                toPeerId: INBOUND_TEST_SENDER_PEER_ID,
                ackedMsgId: 'handed-over',
                status: 'delivered'
            }]);
        }
    );

    it('keeps a copy on the first carrier that names no next hop unanswered, as before', async () => {
        const msg = createInboundTestMessage({ msgId: 'same-carrier', acknowledged: true });

        expect(toRepeatedAcks(await computeSecondArrival(msg, LEAF_PEER, ['rtc', 'rtc']))).toEqual([]);
    });

    // R-S3b-21: the WS receiver receipt counts every frozen member's own ACK, relays included; the relay's
    // forwarded ACKs stay on the first carrier, so the copy answers only for this peer.
    it.each<{ second: ALDeliveryCarrier; named: string; expected: readonly RepeatedAck[]; }>([
        {
            second: 'ws',
            named: 'its own ACK on ws and no forwarded ACK',
            expected: [{
                rowCarrier: 'ws',
                carrier: 'ws',
                toPeerId: INBOUND_TEST_SENDER_PEER_ID,
                ackedMsgId: 'relayed',
                status: 'delivered'
            }]
        },
        { second: 'rtc', named: 'nothing, as before', expected: [] }
    ])('a relay first admitted over rtc answers a copy over $second with $named', async ({ second, expected }) => {
        const bundle = await computeSecondArrival(createRelayedMessage('relayed'), RELAY_PEER, ['rtc', second]);

        expect(toRepeatedAcks(bundle)).toEqual(expected);
        expect(bundle.durableEffects.map((effect) => effect.payload.kind)).toEqual(expected.map(() => 'send-control'));
    });

    // A frozen recipient that answered `not-subscribed` over RTC delivered nothing, and the WS copy is a duplicate it
    // never delivers either: its own ACK on the arrival carrier ends its hop and confirms nobody.
    it('answers a WS copy of a message its RTC copy found not subscribed with the ACK that confirms nobody, delivering nothing', async () => {
        const msg = createFrozenReceiverMessage('not-subscribed-then-ws');

        const bundle = await computeSecondArrival(msg, NOT_SUBSCRIBED_OVER_RTC_PEER, ['rtc', 'ws']);

        expect(toRepeatedAcks(bundle)).toEqual([{
            rowCarrier: 'ws',
            carrier: 'ws',
            toPeerId: INBOUND_TEST_SENDER_PEER_ID,
            ackedMsgId: 'not-subscribed-then-ws',
            status: 'subtree-complete-not-subscribed'
        }]);
        expect(bundle.durableEffects.map((effect) => effect.payload.kind)).toEqual(['send-control']);
    });

    // On the volatile lane the sweep reclaims an unreceipted first copy's owner row; its live-id marker keeps that the
    // first admission delivered nothing, so a later receipted copy still confirms nobody.
    it('answers a receipted retried WS copy with the ACK that confirms nobody after the volatile sweep reclaimed an unreceipted RTC copy\'s owner row', async () => {
        const volatile = createVolatileALInboundRuntimeStores({ namespace: 'duplicate-changes-volatile' }, undefined);
        const receipted = createFrozenReceiverMessage('not-subscribed-swept');
        const unreceipted: ALMessage = {
            ...receipted,
            delivery: { reliability: 'best-effort', ack: 'none' },
            qos: { durability: { algo: 'volatile' } }
        };
        const first = await computeArrival(volatile.admissionStore, unreceipted, { peer: NOT_SUBSCRIBED_OVER_RTC_PEER, carrier: 'rtc' });
        expect(await volatile.admissionStore.commitBundle(first)).toBe('committed');
        volatile.evictExpired();

        const retried = toRetriedHopCopy({ ...receipted, qos: { durability: { algo: 'volatile' } } });
        const bundle = await computeArrival(volatile.admissionStore, retried, {
            peer: NOT_SUBSCRIBED_OVER_RTC_PEER,
            carrier: 'ws'
        });

        expect(toRepeatedAcks(bundle).map((ack) => ack.status)).toEqual(['subtree-complete-not-subscribed']);
    });

    it('keeps the delivered ACK for a WS copy of a message its RTC copy delivered', async () => {
        const msg = createFrozenReceiverMessage('delivered-then-ws');

        expect(toRepeatedAcks(await computeSecondArrival(msg, FROZEN_LEAF_PEER, ['rtc', 'ws'])).map((ack) => ack.status))
            .toEqual(['delivered']);
    });

    it('answers nothing for a message that asked for no acknowledgement', async () => {
        const msg = createInboundTestMessage({ msgId: 'unacknowledged' });

        expect(toRepeatedAcks(await computeSecondArrival(msg, LEAF_PEER, ['rtc', 'ws']))).toEqual([]);
    });
});

describe('receipt for a repeated copy (D1390)', () => {
    it.each(['rtc', 'ws'] as const)('is not given over %s without that record, and writes nothing', async (carrier) => {
        const msg = createFrozenReceiverMessage('never-taken-in');
        const bundle = await computeCopyWithoutOwner(msg, toRetriedHopCopy(msg), carrier);

        expect(bundle.durableEffects).toEqual([]);
        expect(bundle.mutations).toEqual([]);
    });

    it.each(['rtc', 'ws'] as const)('is given over %s when this peer\'s record shows it took the message in', async (carrier) => {
        const msg = createFrozenReceiverMessage('taken-in');
        const bundle = await computeRetriedArrival(msg, toRetriedHopCopy(msg), { peer: FROZEN_LEAF_PEER, carriers: ['rtc', carrier] });

        expect(toRepeatedAcks(bundle).map((ack) => ack.status)).toEqual(['delivered']);
    });
});

// C1, restated (one rule, both carriers): a frozen recipient that buffers its first copy on a gap has delivered
// nothing yet, so no copy draws an answer while it waits, whatever carrier it comes in on; its `delivered` goes out on
// the release, and a copy after the release confirms it again.
describe('a frozen recipient whose first copy waits on a gap', () => {
    it('answers nothing to a WS copy while its RTC copy is buffered', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage('buffered-then-ws', 2);

        const buffered = await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });
        expect(buffered.mutations.map((mutation) => mutation.kind)).toContain('set-buffered');
        expect(await admissionStore.commitBundle(buffered)).toBe('committed');

        const copy = await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier: 'ws' });
        expect(copy.durableEffects).toEqual([]);
    });

    it('records on the buffered slot every carrier that brought a copy, and the release answers delivered on each', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage('buffered-on-both', 2);
        const buffered = await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });
        expect(toBufferedCopyCarriers(buffered)).toEqual([[{ carrier: 'rtc', ackToPeerId: INBOUND_TEST_SENDER_PEER_ID }]]);
        expect(await admissionStore.commitBundle(buffered)).toBe('committed');

        const wsCopy = await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier: 'ws' });
        expect(wsCopy.durableEffects).toEqual([]);
        expect(toBufferedCopyCarriers(wsCopy)).toEqual([[
            { carrier: 'rtc', ackToPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { carrier: 'ws', ackToPeerId: INBOUND_TEST_SENDER_PEER_ID }
        ]]);
        expect(await admissionStore.commitBundle(wsCopy)).toBe('committed');
        const predecessor = await computeArrival(admissionStore, createFrozenReceiverMessage('buffered-on-both-predecessor', 1), {
            peer: FROZEN_LEAF_PEER,
            carrier: 'rtc'
        });
        expect(await admissionStore.commitBundle(predecessor)).toBe('committed');

        const release = await computeBufferedRelease(admissionStore, msg, FROZEN_LEAF_PEER);

        expect(toRepeatedAcks(release)).toEqual(['rtc', 'ws'].map((carrier) => ({
            rowCarrier: carrier,
            carrier,
            toPeerId: INBOUND_TEST_SENDER_PEER_ID,
            ackedMsgId: 'buffered-on-both',
            status: 'delivered'
        })));
    });

    it('answers each carrier on release to the peer that carrier\'s copy came from', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage('buffered-two-peers', 2);
        const fromRelay = { peer: RELAYED_FROZEN_LEAF_PEER, carrier: 'rtc', source: RTC_FROM_RELAY } as const;
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, fromRelay))).toBe('committed');
        const wsCopy = await computeArrival(admissionStore, msg, { peer: RELAYED_FROZEN_LEAF_PEER, carrier: 'ws' });
        expect(toBufferedCopyCarriers(wsCopy)).toEqual([[
            { carrier: 'rtc', ackToPeerId: RELAY_PEER_ID },
            { carrier: 'ws', ackToPeerId: INBOUND_TEST_SENDER_PEER_ID }
        ]]);
        expect(await admissionStore.commitBundle(wsCopy)).toBe('committed');
        const secondWsCopy = await computeArrival(admissionStore, msg, { peer: RELAYED_FROZEN_LEAF_PEER, carrier: 'ws' });
        expect(toBufferedCopyCarriers(secondWsCopy)).toEqual([]);
        expect(secondWsCopy.durableEffects).toEqual([]);
        const predecessor = createFrozenReceiverMessage('buffered-two-peers-predecessor', 1);
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, predecessor, fromRelay))).toBe('committed');

        const release = await computeBufferedRelease(admissionStore, msg, RELAYED_FROZEN_LEAF_PEER);

        expect(toRepeatedAcks(release).map(({ carrier, toPeerId, status }) => ({ carrier, toPeerId, status }))).toEqual([
            { carrier: 'rtc', toPeerId: RELAY_PEER_ID, status: 'delivered' },
            { carrier: 'ws', toPeerId: INBOUND_TEST_SENDER_PEER_ID, status: 'delivered' }
        ]);
    });

    it('records a reshape\'s new parent on the same carrier, and the release answers both parents', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage('buffered-reshaped', 2);
        const fromRelay = { peer: RESHAPED_FROZEN_LEAF_PEER, carrier: 'rtc', source: RTC_FROM_RELAY } as const;
        const fromNewParent = { peer: RESHAPED_FROZEN_LEAF_PEER, carrier: 'rtc', source: RTC_FROM_NEW_PARENT } as const;
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, fromRelay))).toBe('committed');

        const reshaped = await computeArrival(admissionStore, toRetriedHopCopy(msg), fromNewParent);
        expect(reshaped.durableEffects).toEqual([]);
        expect(toBufferedCopyCarriers(reshaped)).toEqual([[
            { carrier: 'rtc', ackToPeerId: RELAY_PEER_ID },
            { carrier: 'rtc', ackToPeerId: NEW_PARENT_PEER_ID }
        ]]);
        expect(await admissionStore.commitBundle(reshaped)).toBe('committed');
        expect(toBufferedCopyCarriers(await computeArrival(admissionStore, toRetriedHopCopy(msg), fromNewParent))).toEqual([]);
        const predecessor = createFrozenReceiverMessage('buffered-reshaped-predecessor', 1);
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, predecessor, fromRelay))).toBe('committed');

        const release = await computeBufferedRelease(admissionStore, msg, RESHAPED_FROZEN_LEAF_PEER);

        expect(toRepeatedAcks(release).map(({ carrier, toPeerId, status }) => ({ carrier, toPeerId, status }))).toEqual([
            { carrier: 'rtc', toPeerId: RELAY_PEER_ID, status: 'delivered' },
            { carrier: 'rtc', toPeerId: NEW_PARENT_PEER_ID, status: 'delivered' }
        ]);
    });

    it.each([
        { recorded: AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 1, written: [AL_MESSAGE_RESOURCE_LIMITS.collectionEntries] },
        { recorded: AL_MESSAGE_RESOURCE_LIMITS.collectionEntries, written: [] }
    ])('a slot holding $recorded pairs records a new parent\'s pair up to the bound its decoder reads, and none past it', async ({ recorded, written }) => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage(`buffered-at-cap-${recorded}`, 2);
        const fromRelay = { peer: RESHAPED_FROZEN_LEAF_PEER, carrier: 'rtc', source: RTC_FROM_RELAY } as const;
        const buffered = await computeArrival(admissionStore, msg, fromRelay);
        const filled = buffered.mutations.map((mutation) =>
            mutation.kind === 'set-buffered'
                ? {
                    ...mutation,
                    snapshot: {
                        ...mutation.snapshot,
                        copyCarriers: [
                            ...mutation.snapshot.copyCarriers,
                            ...Array.from({ length: recorded - 1 }, (_, index) => ({ carrier: 'ws' as const, ackToPeerId: `sender-${index}` }))
                        ]
                    }
                }
                : mutation
        );
        expect(await admissionStore.commitBundle({ ...buffered, mutations: filled })).toBe('committed');

        const reshaped = await computeArrival(admissionStore, toRetriedHopCopy(msg), { ...fromRelay, source: RTC_FROM_NEW_PARENT });

        expect(toBufferedCopyCarriers(reshaped).map((copyCarriers) => copyCarriers.length)).toEqual(written);
        expect(await admissionStore.commitBundle(reshaped)).toBe('committed');
    });

    it('records nothing more for a same-carrier copy of a message it holds buffered: its carrier is already on the slot', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage('buffered-same-carrier', 2);
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' })))
            .toBe('committed');

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });

        expect(toBufferedCopyCarriers(retried)).toEqual([]);
    });

    it.each(['rtc', 'ws'] as const)(
        'a leaf answers nothing to a same-carrier retried copy over %s of a message it holds buffered',
        async (carrier) => {
            const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
            const msg = createFrozenReceiverMessage(`buffered-retried-${carrier}`, 2);
            const buffered = await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier });
            expect(buffered.mutations.map((mutation) => mutation.kind)).toContain('set-buffered');
            expect(await admissionStore.commitBundle(buffered)).toBe('committed');

            const retried = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer: FROZEN_LEAF_PEER, carrier });

            expect(retried.durableEffects).toEqual([]);
        }
    );

    // Characterization of the ruled rule (one rule, both carriers): a relay row does not exempt the cross-carrier answer.
    it('a relay holding a relay row answers nothing to a WS copy while its RTC copy is buffered', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg: ALMessage = {
            ...createFrozenReceiverMessage('relay-buffered-then-ws', 2),
            targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS], snapshotVersion: 1 }
        };
        const buffered = await computeArrival(admissionStore, msg, { peer: RELAY_PEER, carrier: 'rtc' });
        expect(buffered.mutations.map((mutation) => mutation.kind)).toEqual(expect.arrayContaining(['set-buffered', 'set-control-pending']));
        expect(await admissionStore.commitBundle(buffered)).toBe('committed');

        const copy = await computeArrival(admissionStore, msg, { peer: RELAY_PEER, carrier: 'ws' });

        expect(copy.durableEffects).toEqual([]);
    });

    it.each(['rtc', 'ws'] as const)('after the release delivered it, a retried copy over %s answers delivered', async (carrier) => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage(`released-retried-${carrier}`, 2);
        const predecessor = createFrozenReceiverMessage(`released-retried-predecessor-${carrier}`, 1);
        for (const arrival of [msg, predecessor]) {
            const bundle = await computeArrival(admissionStore, arrival, { peer: FROZEN_LEAF_PEER, carrier });
            expect(await admissionStore.commitBundle(bundle)).toBe('committed');
        }
        expect(await admissionStore.commitBundle(await computeBufferedRelease(admissionStore, msg, FROZEN_LEAF_PEER)))
            .toBe('committed');
        await completeOrderedDeliveries(admissionStore, [predecessor, msg], 'delivered');

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer: FROZEN_LEAF_PEER, carrier });

        expect(toRepeatedAcks(retried)).toEqual([{
            rowCarrier: carrier,
            carrier,
            toPeerId: INBOUND_TEST_SENDER_PEER_ID,
            ackedMsgId: `released-retried-${carrier}`,
            status: 'delivered'
        }]);
    });

    it('answers a WS copy delivered after the release delivered its buffered RTC copy', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage('released-then-ws', 2);
        const predecessor = createFrozenReceiverMessage('released-predecessor', 1);
        for (const arrival of [msg, predecessor]) {
            const bundle = await computeArrival(admissionStore, arrival, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });
            expect(await admissionStore.commitBundle(bundle)).toBe('committed');
        }

        const release = await computeBufferedRelease(admissionStore, msg, FROZEN_LEAF_PEER);
        expect(release.mutations.map((mutation) => mutation.kind)).toContain('set-msg-owner');
        expect(await admissionStore.commitBundle(release)).toBe('committed');
        await completeOrderedDeliveries(admissionStore, [predecessor, msg], 'delivered');

        const copy = await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier: 'ws' });
        expect(toRepeatedAcks(copy).map((ack) => ack.status)).toEqual(['delivered']);
    });

    it('still answers a WS copy with the ACK that confirms nobody when its RTC copy found it not subscribed', async () => {
        const msg = createFrozenReceiverMessage('not-subscribed-gap-then-ws', 2);

        const bundle = await computeSecondArrival(msg, NOT_SUBSCRIBED_OVER_RTC_PEER, ['rtc', 'ws']);

        expect(toRepeatedAcks(bundle).map((ack) => ack.status)).toEqual(['subtree-complete-not-subscribed']);
    });
});

// Item 17, case 3 before: the gap-closing copy was admitted, so the track no longer lists the held sequence, but its
// release has not run and may yet deliver nothing. The retried copy is held as while the gap stood (ruled 2026-12-08).
describe('a frozen recipient whose gap closed before the held copy\'s release', () => {
    /** Admits `held` behind the gap at 1, then the predecessor that closes it, and leaves the release unrun. */
    async function closeGapBeforeRelease(store: ALInboundAdmissionStore, held: ALMessage, carrier: ALDeliveryCarrier): Promise<void> {
        const predecessor = createFrozenReceiverMessage(`${held.id.msgId}-predecessor`, 1);
        for (const arrival of [held, predecessor]) {
            expect(await store.commitBundle(await computeArrival(store, arrival, { peer: FROZEN_LEAF_PEER, carrier })))
                .toBe('committed');
        }
    }

    it.each(['rtc', 'ws'] as const)('answers nothing to a same-carrier retried copy over %s', async (carrier) => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createFrozenReceiverMessage(`gap-closed-retried-${carrier}`, 2);
        await closeGapBeforeRelease(admissionStore, held, carrier);

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(held), { peer: FROZEN_LEAF_PEER, carrier });

        expect(toRepeatedAcks(retried)).toEqual([]);
    });

    it('records a WS copy on the slot, and the release answers delivered on both carriers', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createFrozenReceiverMessage('gap-closed-then-ws', 2);
        await closeGapBeforeRelease(admissionStore, held, 'rtc');

        const wsCopy = await computeArrival(admissionStore, held, { peer: FROZEN_LEAF_PEER, carrier: 'ws' });
        expect(toRepeatedAcks(wsCopy)).toEqual([]);
        expect(toBufferedCopyCarriers(wsCopy)).toEqual([[
            { carrier: 'rtc', ackToPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { carrier: 'ws', ackToPeerId: INBOUND_TEST_SENDER_PEER_ID }
        ]]);
        expect(await admissionStore.commitBundle(wsCopy)).toBe('committed');

        const release = await computeBufferedRelease(admissionStore, held, FROZEN_LEAF_PEER);

        expect(toRepeatedAcks(release).map(({ carrier, status }) => ({ carrier, status }))).toEqual([
            { carrier: 'rtc', status: 'delivered' },
            { carrier: 'ws', status: 'delivered' }
        ]);
    });

    // The ruled cost: the slot outlives the release's commit until its delivery completes, so a copy in between waits
    // for its next retry; the release already answered the carriers recorded before it.
    it('answers nothing to a retried copy after the release committed and before its delivery completed', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createFrozenReceiverMessage('released-not-completed', 2);
        await closeGapBeforeRelease(admissionStore, held, 'rtc');
        expect(await admissionStore.commitBundle(await computeBufferedRelease(admissionStore, held, FROZEN_LEAF_PEER)))
            .toBe('committed');

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(held), { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });

        expect(toRepeatedAcks(retried)).toEqual([]);
    });

    // A pair a held copy records leaves the completion's guard alone ("Narrow the guard", ruled 2026-12-08). Before, a
    // new parent's copy recorded between each completion attempt's read and its write made every attempt lose, and the
    // completion handed the delivered message back to be dispatched again. A copy recorded there draws no answer; it and
    // the other parents' copies are answered delivered at their retry, and none is dispatched. The release still answers
    // every pair recorded before it.
    it('completes while a new parent records its copy inside each attempt, and answers each parent at its retry', async () => {
        const reshapeParentPeerIds = ['relay-2', 'relay-3', 'relay-4'];
        const beforeReleaseParentPeerId = 'relay-5';
        const peer: ReceivingPeer = {
            planner: (msg, source, observations) =>
                planALMessageHandling(msg, {
                    ...observations,
                    selfPeerId: INBOUND_TEST_SELF_PEER_ID,
                    fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
                    connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID, RELAY_PEER_ID, beforeReleaseParentPeerId, ...reshapeParentPeerIds],
                    groupMemberPeerIds: [
                        INBOUND_TEST_SELF_PEER_ID,
                        INBOUND_TEST_SENDER_PEER_ID,
                        RELAY_PEER_ID,
                        beforeReleaseParentPeerId,
                        ...reshapeParentPeerIds
                    ]
                }),
            canForward: false,
            forwardsRetriedCopies: false
        };
        const fromParent = (peerId: string) => ({ peer, carrier: 'rtc', source: { kind: 'rtc-peer', peerId } } as const);
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createFrozenReceiverMessage('released-while-reshaped', 2);
        const predecessor = createFrozenReceiverMessage('released-while-reshaped-predecessor', 1);
        for (const arrival of [held, predecessor]) {
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, arrival, fromParent(RELAY_PEER_ID))))
                .toBe('committed');
        }
        for (const beforeRelease of [fromParent(beforeReleaseParentPeerId), { peer, carrier: 'ws' } as const]) {
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, toRetriedHopCopy(held), beforeRelease)))
                .toBe('committed');
        }
        const release = await computeBufferedRelease(admissionStore, held, peer);
        expect(toRepeatedAcks(release).map(({ carrier, toPeerId, status }) => ({ carrier, toPeerId, status }))).toEqual([
            { carrier: 'rtc', toPeerId: RELAY_PEER_ID, status: 'delivered' },
            { carrier: 'rtc', toPeerId: beforeReleaseParentPeerId, status: 'delivered' },
            { carrier: 'ws', toPeerId: INBOUND_TEST_SENDER_PEER_ID, status: 'delivered' }
        ]);
        expect(await admissionStore.commitBundle(release)).toBe('committed');
        const orderedDelivery = createInboundTestOrderedDelivery(admissionStore, { planIncomingMessage: peer.planner });
        expect(await orderedDelivery.complete(predecessor, 'delivered', 0)).toMatchObject({ kind: 'completed' });
        const pendingParentPeerIds = [...reshapeParentPeerIds];
        const inWindowCopies: ALInboundCommitBundle[] = [];
        const readBufferedRelease = admissionStore.readBufferedRelease.bind(admissionStore);
        vi.spyOn(admissionStore, 'readBufferedRelease').mockImplementation(async (input) => {
            const read = await readBufferedRelease(input);
            const parentPeerId = input.seq === 2 ? pendingParentPeerIds.shift() : undefined;
            if (parentPeerId !== undefined) {
                const copy = await computeArrival(admissionStore, toRetriedHopCopy(held), fromParent(parentPeerId));
                expect(await admissionStore.commitBundle(copy)).toBe('committed');
                inWindowCopies.push(copy);
            }
            return read;
        });

        expect(await orderedDelivery.complete(held, 'delivered', 1)).toEqual({
            kind: 'completed',
            position: { trackKey: toALOrderingTrackKey(held), completedThrough: 2 }
        });

        expect(inWindowCopies.map((copy) => copy.durableEffects)).toEqual([[]]);
        expect(toBufferedCopyCarriers(inWindowCopies[0]!).map((copyCarriers) => copyCarriers.at(-1))).toEqual([
            { carrier: 'rtc', ackToPeerId: 'relay-2' }
        ]);
        vi.restoreAllMocks();
        for (const parentPeerId of reshapeParentPeerIds) {
            const retried = await computeArrival(admissionStore, toRetriedHopCopy(held), fromParent(parentPeerId));
            expect(retried.durableEffects.map((effect) => effect.payload.kind)).toEqual(['send-control']);
            expect(toRepeatedAcks(retried).map(({ carrier, toPeerId, status }) => ({ carrier, toPeerId, status }))).toEqual([
                { carrier: 'rtc', toPeerId: parentPeerId, status: 'delivered' }
            ]);
        }
    });

    // Limit (item 17, question 5): a copy admitted in order is answered at its admission, so its retry is too.
    it('still answers a retried copy of a message admitted in order before its delivery completes', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const inOrder = createFrozenReceiverMessage('in-order-awaiting-delivery', 1);
        const admitted = await computeArrival(admissionStore, inOrder, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });
        expect(toBufferedCopyCarriers(admitted)).toHaveLength(1);
        expect(await admissionStore.commitBundle(admitted)).toBe('committed');

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(inOrder), { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });

        expect(toRepeatedAcks(retried).map((ack) => ack.status)).toEqual(['delivered']);
    });
});

/**
 * A message whose buffered copy the track completed without handing it to the application, as a release does for a plan
 * it may not deliver, and then a retried copy of it. Each case is one in which the answer confirms no delivery.
 */
describe('a retried copy of a buffered message its track completed without a delivery', () => {
    /** The sender's room refuses the retry as its room refuses a sender fenced since the hold. */
    const FENCED_SENDER_PEER: ReceivingPeer = {
        planner: (msg, source, observations) =>
            toRtcRoomSnapshotHandlingPlan(
                FROZEN_LEAF_PEER.planner(msg, source, observations),
                { kind: 'unauthorized', cause: 'membership-fenced', reason: 'Room sender is not an active member of the room roster' },
                INBOUND_TEST_SENDER_PEER_ID
            ),
        canForward: false,
        forwardsRetriedCopies: false
    };

    /** Admits `held` behind the gap at 1, then its predecessor, and completes both without a delivery. */
    async function completeHeldWithoutDelivery(store: ALInboundAdmissionStore, held: ALMessage): Promise<void> {
        const predecessor = createFrozenReceiverMessage(`${held.id.msgId}-predecessor`, 1);
        const arrival = { peer: FROZEN_LEAF_PEER, carrier: 'rtc' } as const;
        expect(await store.commitBundle(await computeArrival(store, held, arrival))).toBe('committed');
        expect(await store.commitBundle(await computeArrival(store, predecessor, arrival))).toBe('committed');
        await completeOrderedDeliveries(store, [predecessor, held], 'undelivered');
    }

    // R20 case 3, after the completion: the copy plans as one still subscribed, so only the owner row tells it that the
    // first admission's message never reached the application.
    it('answers a retry over RTC from a recipient still subscribed with the ACK that confirms nobody', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createFrozenReceiverMessage('completed-still-subscribed', 2);
        await completeHeldWithoutDelivery(admissionStore, held);

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(held), { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });

        expect(toRepeatedAcks(retried).map((ack) => ack.status)).toEqual(['subtree-complete-not-subscribed']);
    });

    // Ruled 2026-12-08 (question 2): a unicast's addressee is answered as a frozen recipient is.
    it('answers a unicast addressee\'s retry with the ACK that confirms nobody', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createInboundTestMessage({ msgId: 'completed-unicast', seq: 2, acknowledged: true });
        const predecessor = createInboundTestMessage({ msgId: 'completed-unicast-predecessor', seq: 1, acknowledged: true });
        const arrival = { peer: LEAF_PEER, carrier: 'rtc' } as const;
        for (const msg of [held, predecessor]) {
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, arrival))).toBe('committed');
        }
        const orderedDelivery = createInboundTestOrderedDelivery(admissionStore);
        expect(await orderedDelivery.complete(predecessor, 'delivered', 0)).toMatchObject({ kind: 'completed' });
        expect(await orderedDelivery.complete(held, 'undelivered', 1)).toMatchObject({ kind: 'completed' });

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(held), arrival);

        expect(toRepeatedAcks(retried).map((ack) => ack.status)).toEqual(['subtree-complete-not-subscribed']);
    });

    // R20 case 2: the other carrier plans the copy afresh, and a WS copy from a recipient still subscribed is planned
    // a duplicate and answered from the owner row the RTC copy's release left.
    it('answers a WS copy with the ACK that confirms nobody once a release completed its RTC copy undelivered', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createFrozenReceiverMessage('released-undelivered-then-ws', 2);
        const predecessor = createFrozenReceiverMessage('released-undelivered-then-ws-predecessor', 1);
        const arrival = { peer: FROZEN_LEAF_PEER, carrier: 'rtc' } as const;
        for (const msg of [held, predecessor]) {
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, arrival))).toBe('committed');
        }
        expect(
            await createInboundTestOrderedDelivery(admissionStore, { planIncomingMessage: FROZEN_LEAF_PEER.planner })
                .complete(predecessor, 'delivered', 0)
        ).toMatchObject({ kind: 'completed' });
        const trackKey = toALOrderingTrackKey(held)!;
        const slot = await admissionStore.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() });
        const fenced = createInboundTestOrderedDelivery(admissionStore, { planIncomingMessage: FENCED_SENDER_PEER.planner });
        expect(
            await fenced.release({
                trackKey,
                seq: 2,
                effectId: slot!.snapshot.delivery!.effectId,
                claim: { deliverableUntilMs: Number.MAX_SAFE_INTEGER, recovered: false }
            })
        ).toMatchObject({
            kind: 'undelivered',
            completion: { kind: 'completed' }
        });

        const copy = await computeArrival(admissionStore, held, { peer: FROZEN_LEAF_PEER, carrier: 'ws' });

        expect(toRepeatedAcks(copy).map((ack) => ack.status)).toEqual(['subtree-complete-not-subscribed']);
    });

    it('answers nothing to a retry over RTC from a sender its room has fenced since', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createFrozenReceiverMessage('completed-fenced', 2);
        await completeHeldWithoutDelivery(admissionStore, held);

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(held), { peer: FENCED_SENDER_PEER, carrier: 'rtc' });

        expect(toRepeatedAcks(retried)).toEqual([]);
    });

    it('answers a retry to a session outside the frozen audience with the ACK that confirms nobody', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held: ALMessage = {
            ...createFrozenReceiverMessage('completed-outside-audience', 1),
            targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['downstream-1'], snapshotVersion: 1 }
        };
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, held, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' })))
            .toBe('committed');

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(held), { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });

        expect(toRepeatedAcks(retried).map((ack) => ack.status)).toEqual(['subtree-complete']);
    });

    it('answers a retry to a recipient that unsubscribed since the hold with the ACK that confirms nobody', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = createFrozenReceiverMessage('completed-unsubscribed', 2);
        await completeHeldWithoutDelivery(admissionStore, held);

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(held), { peer: NOT_SUBSCRIBED_OVER_RTC_PEER, carrier: 'rtc' });

        expect(toRepeatedAcks(retried).map((ack) => ack.status)).toEqual(['subtree-complete-not-subscribed']);
    });

    // While the gap stands nothing is confirmed: the leaf's two carriers are pinned above (`a leaf answers nothing to a
    // same-carrier retried copy`, `answers nothing to a WS copy while its RTC copy is buffered`), as is a relay's WS copy.
    it('a relay that is itself a recipient answers its parent\'s retried copy of a message it holds buffered with no confirmation of its own', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg: ALMessage = {
            ...createFrozenReceiverMessage('relay-recipient-buffered-retried', 2),
            targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS], snapshotVersion: 1 }
        };
        const buffered = await computeArrival(admissionStore, msg, { peer: RELAY_PEER, carrier: 'rtc' });
        expect(buffered.mutations.map((mutation) => mutation.kind)).toEqual(expect.arrayContaining(['set-buffered', 'set-control-pending']));
        expect(toRepeatedAcks(buffered)).toEqual([]);
        expect(await admissionStore.commitBundle(buffered)).toBe('committed');

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer: RELAY_PEER, carrier: 'rtc' });

        expect(toRepeatedAcks(retried)).toEqual([]);
    });

    /** Each copy as `from`, or `from!` when the recorded parent left before it; what the release then answers. */
    describe.each(['subtree', 'receiver'] as const)('a relay that holds the message buffered under a %s receipt', (algo) => {
        const FIRST_PARENT = 'first-parent';
        const ORIGIN = INBOUND_TEST_SENDER_PEER_ID;

        it.each([
            { name: 'a sibling', copies: ['sibling'], parent: FIRST_PARENT, others: ['sibling'] },
            { name: 'the origin, a new parent', copies: [ORIGIN], parent: ORIGIN, others: [FIRST_PARENT] },
            { name: 'a second and a third parent', copies: ['second-parent!', ORIGIN], parent: ORIGIN, others: [FIRST_PARENT, 'second-parent'] },
            { name: 'a sibling that then becomes the parent', copies: ['sibling', 'sibling!'], parent: 'sibling', others: [FIRST_PARENT] }
        ])('confirms nothing on a copy of $name, and answers each once released', async ({ copies, parent, others }) => {
            const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
            const msg = createRelayedOrderedMessage('relay-held-second-sender', 2, algo);
            const first = { peer: RELAY_PEER, carrier: 'rtc', source: toRtcPeerSource(FIRST_PARENT) } as const;
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, first))).toBe('committed');

            for (const copyFrom of copies) {
                const copy = await computeArrival(admissionStore, toRetriedHopCopy(msg), {
                    ...first,
                    source: toRtcPeerSource(copyFrom.replace('!', '')),
                    recordedParentPresent: !copyFrom.endsWith('!')
                });
                expect(toRepeatedAcks(copy)).toEqual([]);
                expect(await admissionStore.commitBundle(copy)).toBe('committed');
            }

            const predecessor = createRelayedOrderedMessage('relay-held-predecessor', 1, algo);
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, predecessor, first))).toBe('committed');
            const released = await computeBufferedRelease(admissionStore, msg, RELAY_PEER);
            expect(toRepeatedAcks(released).map((ack) => [ack.toPeerId, ack.status])).toEqual([
                ...(algo === 'receiver' ? [[parent, 'accepted']] : []),
                ...others.map((peerId) => [peerId, 'delivered'])
            ]);
        });
    });

    it('answers `delivered` again under a subtree receipt when its subscription ended after it delivered the message', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createRelayedOrderedMessage('leaf-delivered-unsubscribed', 1, 'subtree');
        const first = await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });
        expect(await admissionStore.commitBundle(first)).toBe('committed');

        const copy = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer: NOT_SUBSCRIBED_OVER_RTC_PEER, carrier: 'rtc' });

        expect(toRepeatedAcks(copy).map((ack) => ack.status)).toEqual(['delivered']);
    });

    /** Its own ACK then ends the hop: a `subtree` receipt counts no recipients, a `receiver` receipt puts it outside. */
    describe.each([['subtree', 'subtree-complete'], ['receiver', 'subtree-complete-not-subscribed']] as const)(
        'a page whose subscription ended while it holds a message under a %s receipt',
        (algo, ended) => {
            const ORIGIN = INBOUND_TEST_SENDER_PEER_ID;

            it.each([
                { name: 'a sibling', parents: ['first-parent'], copyFrom: 'sibling', answered: 'sibling' },
                { name: 'the origin, a second parent', parents: ['first-parent'], copyFrom: ORIGIN, answered: 'first-parent' },
                { name: 'the origin, a third parent', parents: ['first-parent', 'second-parent'], copyFrom: ORIGIN, answered: 'second-parent' }
            ])('answers a copy of $name at once as a relay', async ({ parents, copyFrom, answered }) => {
                const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
                const msg = createRelayedOrderedMessage('relay-held-unsubscribed', 2, algo);
                for (const parent of parents) {
                    const arrival = await computeArrival(admissionStore, parent === 'first-parent' ? msg : toRetriedHopCopy(msg), {
                        peer: RELAY_PEER,
                        carrier: 'rtc',
                        source: toRtcPeerSource(parent),
                        recordedParentPresent: false
                    });
                    expect(await admissionStore.commitBundle(arrival)).toBe('committed');
                }

                const copy = await computeArrival(admissionStore, toRetriedHopCopy(msg), {
                    peer: NOT_SUBSCRIBED_RELAY_PEER,
                    carrier: 'rtc',
                    source: toRtcPeerSource(copyFrom)
                });

                expect(toRepeatedAcks(copy).map((ack) => [ack.toPeerId, ack.status])).toEqual([[answered, ended]]);
                expect(await admissionStore.commitBundle(copy)).toBe('committed');
            });

            it('answers its parent\'s copy at once as a leaf', async () => {
                const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
                const msg = createRelayedOrderedMessage('leaf-held-unsubscribed', 2, algo);
                const first = await computeArrival(admissionStore, msg, { peer: FROZEN_LEAF_PEER, carrier: 'rtc' });
                expect(await admissionStore.commitBundle(first)).toBe('committed');

                const copy = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer: NOT_SUBSCRIBED_OVER_RTC_PEER, carrier: 'rtc' });

                expect(toRepeatedAcks(copy).map((ack) => [ack.toPeerId, ack.status])).toEqual([[ORIGIN, ended]]);
                expect(await admissionStore.commitBundle(copy)).toBe('committed');
            });

            it('answers the origin again at the release when it subscribes again before', async () => {
                const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
                const msg = createRelayedOrderedMessage('leaf-held-subscribed-again', 2, algo);
                const leaf = createRelayPeer([]);
                const first = { peer: leaf, carrier: 'rtc', source: toRtcPeerSource('first-parent') } as const;
                expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, first))).toBe('committed');
                // A newer layout names this leaf next hops, so a copy of the origin could open it a relay row.
                for (const peer of [toPlacedPeer(NOT_SUBSCRIBED_RELAY_PEER), toPlacedPeer(RELAY_PEER)]) {
                    const copy = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer, carrier: 'rtc' });
                    expect(await admissionStore.commitBundle(copy)).toBe('committed');
                }
                const predecessor = createRelayedOrderedMessage('leaf-held-predecessor', 1, algo);
                expect(await admissionStore.commitBundle(await computeArrival(admissionStore, predecessor, first))).toBe('committed');

                const released = await computeBufferedRelease(admissionStore, msg, leaf);

                expect(toRepeatedAcks(released).map((ack) => [ack.toPeerId, ack.status])).toEqual([
                    ['first-parent', 'delivered'],
                    [ORIGIN, 'delivered']
                ]);
            });
        }
    );
});

/** R20 case 1: a newer message of the same supersedence key replaced a held message, which is never delivered. */
describe('a retried copy of a held message a newer message of its supersedence key replaced', () => {
    const LATEST_WINS_ARRIVAL = { peer: FROZEN_LEAF_PEER, carrier: 'rtc' } as const;

    function createLatestWinsMessage(msgId: string, seq: number): ALMessage {
        const message = createFrozenReceiverMessage(msgId, seq);
        return { ...message, qos: { ...message.qos, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'feed-latest' } } } };
    }

    it('marks the replaced message\'s owner row as delivering nothing in the newer message\'s admission commit', async () => {
        const namespace = 'inbound-replaced-owner';
        const { backend, stores: { admissionStore } } = createInboundTestBackendStores({
            namespace,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const replaced = createLatestWinsMessage('replaced', 2);
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, replaced, LATEST_WINS_ARRIVAL))).toBe('committed');

        const replacing = await computeArrival(admissionStore, createLatestWinsMessage('replacing', 3), LATEST_WINS_ARRIVAL);

        expect(replacing.mutations).toContainEqual(expect.objectContaining({
            kind: 'mark-msg-owner-undelivered',
            msgId: 'replaced',
            senderId: INBOUND_TEST_SENDER_PEER_ID
        }));
        expect(await admissionStore.commitBundle(replacing)).toBe('committed');
        expect(await readInboundTestMessageOwner({ backend, namespace, msgId: 'replaced', senderId: INBOUND_TEST_SENDER_PEER_ID }))
            .toMatchObject({ deliveredLocally: false });
    });

    it('answers a retry from a recipient still subscribed with the ACK that confirms nobody once the gap closed', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const replaced = createLatestWinsMessage('replaced-retried', 2);
        const arrivals = [
            replaced,
            createLatestWinsMessage('replaced-retried-newer', 3),
            createFrozenReceiverMessage('replaced-retried-predecessor', 1)
        ];
        for (const msg of arrivals) {
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, LATEST_WINS_ARRIVAL))).toBe('committed');
        }

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(replaced), LATEST_WINS_ARRIVAL);

        expect(toRepeatedAcks(retried).map((ack) => ack.status)).toEqual(['subtree-complete-not-subscribed']);
    });

    it.each(['sibling', INBOUND_TEST_SENDER_PEER_ID])('a relay never confirms itself to anyone on a later copy from %s', async (copyFrom) => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const recipientPeerIds = [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS];
        const targets = { mode: 'multicast', groupRef: ROOM, recipientPeerIds, snapshotVersion: 1 } as const;
        const replaced: ALMessage = { ...createLatestWinsMessage('relay-replaced', 2), targets };
        const first = { peer: RELAY_PEER, carrier: 'rtc', source: toRtcPeerSource('first-parent') } as const;
        for (const msg of [replaced, { ...createLatestWinsMessage('relay-replaced-newer', 3), targets }]) {
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, first))).toBe('committed');
        }

        const copy = await computeArrival(admissionStore, toRetriedHopCopy(replaced), { ...first, source: toRtcPeerSource(copyFrom) });

        const answered = copyFrom === 'sibling' ? 'sibling' : 'first-parent';
        expect(toRepeatedAcks(copy).map((ack) => [ack.toPeerId, ack.status])).toEqual([[answered, 'subtree-complete-not-subscribed']]);
    });
});

/** R20 case 4: the copy's commit carries the message's deadline, and the store refuses a commit past it. */
describe('a retried copy after its message\'s deadline', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('commits expired and sends nothing', async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenReceiverMessage('retried-after-deadline');
        const arrival = { peer: FROZEN_LEAF_PEER, carrier: 'rtc' } as const;
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, arrival))).toBe('committed');
        vi.setSystemTime(msg.constraints!.expiresAtMs!);

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(msg), arrival);

        expect(retried.admissionExpiresAtMs).toBe(msg.constraints!.expiresAtMs);
        expect(await admissionStore.commitBundle(retried)).toBe('expired');
    });
});

describe('a relay answering the retried copy its parent resends', () => {
    it.each<{ shape: string; msg: ALMessage; accepted: readonly ALAckStatus[]; }>([
        {
            shape: 'a recipient of the frozen audience confirms itself again',
            msg: {
                ...createRelayedMessage('frozen-recipient'),
                targets: {
                    mode: 'multicast',
                    groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
                    recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS],
                    snapshotVersion: 1
                }
            },
            accepted: ['accepted']
        },
        {
            shape: 'a relay forwarding a unicast addressed to another peer confirms nothing',
            msg: createRelayedUnicast('relayed-unicast', DOWNSTREAM_PEER_IDS[0]),
            accepted: []
        }
    ])('$shape', async ({ msg, accepted }) => {
        const bundle = await computeRetriedArrival(msg, toRetriedHopCopy(msg), { peer: RELAY_PEER, carriers: ['rtc', 'rtc'] });

        expect(toRepeatedAcks(bundle).map((ack) => ack.status)).toEqual(accepted);
        expect(bundle.durableEffects.map((effect) => effect.payload.kind)).toContain('forward-message');
    });
});

// 6c: a message that asked for no receipt keeps no relay row, so nothing tells a repair from another copy; the peer the
// message first arrived from is the one whose copy is passed down again.
describe('a relay answering the retried copy its parent resends once the stored envelope is gone', () => {
    it('forwards nothing to the children it still waits on', async () => {
        const msg = createRelayedMessage('envelope-gone');

        const bundle = await computeCopyWithoutEnvelope(msg, toRetriedHopCopy(msg));

        expect(bundle.durableEffects.map((effect) => effect.payload.kind)).toEqual([]);
    });
});

describe('a relay answering a copy of a message that asked for no receipt', () => {
    const UNRECEIPTED = createRelayedMessage('unreceipted');
    const UNRECEIPTED_MSG: ALMessage = { ...UNRECEIPTED, delivery: { reliability: 'at-least-once', ack: 'none' } };
    const FROM_DOWNSTREAM: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: DOWNSTREAM_PEER_IDS[0] };

    /** A copy that names this relay a next hop beside the children the planner reads as its own next hops. */
    const PARENT_COPY: ALMessage = {
        ...UNRECEIPTED_MSG,
        forwarding: { nextHopPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS] }
    };

    /** Commits the parent's first copy over rtc, then computes what a copy from `source` would commit. */
    async function computeCopyFrom(source: ALInboundMessageRuntime.Source, copy = PARENT_COPY) {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, UNRECEIPTED_MSG, { peer: RELAY_PEER, carrier: 'rtc' })))
            .toBe('committed');
        return await computeArrival(admissionStore, copy, { peer: RELAY_PEER, carrier: 'rtc', source });
    }

    function toRetriedForwards(bundle: ALInboundCommitBundle) {
        return bundle.durableEffects.flatMap((effect) =>
            effect.payload.kind === 'forward-message' ? [{ fromPeerId: effect.payload.fromPeerId, retryPeerIds: effect.payload.retryPeerIds }] : []
        );
    }

    it('passes the parent\'s copy down to its next hops again, answering nothing', async () => {
        const bundle = await computeCopyFrom(SOURCES.rtc);

        expect(toRetriedForwards(bundle)).toEqual([{ fromPeerId: INBOUND_TEST_SENDER_PEER_ID, retryPeerIds: DOWNSTREAM_PEER_IDS }]);
        expect(toRepeatedAcks(bundle)).toEqual([]);
        expect(bundle.mutations).toEqual([]);
    });

    // The lane's sweep releases an envelope whose work ended while its owner row lives, so a forward would read nothing.
    it('passes down nothing once the stored envelope is gone', async () => {
        expect(toRetriedForwards(await computeCopyWithoutEnvelope(UNRECEIPTED_MSG, PARENT_COPY))).toEqual([]);
    });

    // A copy of the live id may name a later deadline than the first; its forward reads the first copy's envelope, so it
    // must not outlive it, or the lane's sweep would meet a pending forward with no envelope.
    it('ends a retried forward no later than the stored envelope it reads, whatever deadline the copy names', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const first = await computeArrival(admissionStore, UNRECEIPTED_MSG, { peer: RELAY_PEER, carrier: 'rtc' });
        expect(await admissionStore.commitBundle(first)).toBe('committed');
        const envelopeRetainedUntilMs = Math.max(...first.durableEffects.map((effect) => effect.expireAtTimestamp ?? 0));
        const later: ALMessage = { ...PARENT_COPY, constraints: { expiresAtMs: envelopeRetainedUntilMs + 60_000 } };

        const bundle = await computeArrival(admissionStore, later, { peer: RELAY_PEER, carrier: 'rtc' });

        const forwards = bundle.durableEffects.filter((effect) => effect.payload.kind === 'forward-message');
        expect(forwards.map((effect) => effect.expireAtTimestamp)).toEqual([envelopeRetainedUntilMs]);
    });

    it('passes down nothing on a lane that forwards no retried copy', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const lane = { ...RELAY_PEER, forwardsRetriedCopies: false };
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, UNRECEIPTED_MSG, { peer: lane, carrier: 'rtc' })))
            .toBe('committed');

        const bundle = await computeArrival(admissionStore, PARENT_COPY, { peer: lane, carrier: 'rtc' });

        expect(toRetriedForwards(bundle)).toEqual([]);
        expect(bundle.durableEffects).toEqual([]);
    });

    it('passes down no copy from a neighbour other than the parent', async () => {
        expect(toRetriedForwards(await computeCopyFrom(FROM_DOWNSTREAM))).toEqual([]);
    });

    it('passes down no parent copy that names this relay as no next hop', async () => {
        const elsewhere = { ...UNRECEIPTED_MSG, forwarding: { nextHopPeerIds: ['another-relay', ...DOWNSTREAM_PEER_IDS] } };

        expect(toRetriedForwards(await computeCopyFrom(SOURCES.rtc, elsewhere))).toEqual([]);
    });

    // Characterization: the origin's re-admission on the other carrier after a hand-over arrives from the same peer,
    // whether a WS session or the trusted server hands it over (the server's copy names the origin as its sender), so it
    // is passed down again over the relay's own next hops, as a repair copy is.
    it.each(
        [
            ['a WS session', SOURCES.ws],
            ['the trusted server', { kind: 'trusted-server' } as const]
        ] as const
    )('passes down the parent\'s copy on the other carrier, handed over by %s, as it passes down a repair copy', async (_name, source) => {
        expect(toRetriedForwards(await computeCopyFrom(source))).toEqual([
            { fromPeerId: INBOUND_TEST_SENDER_PEER_ID, retryPeerIds: DOWNSTREAM_PEER_IDS }
        ]);
    });
});

/** A frozen-audience room message this relay forwards to both downstream peers, itself a recipient too. */
function createFrozenRelayedMessage(msgId: string): ALMessage {
    return {
        ...createRelayedMessage(msgId),
        targets: {
            mode: 'multicast',
            groupRef: ROOM,
            recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS],
            snapshotVersion: 1
        }
    };
}

/** Admits a child's control at the relay through the pure control admission, as the control runtime does; returns what it committed. */
async function commitChildControl(
    store: ALInboundAdmissionStore,
    control: Readonly<{ type: 'ack'; payload: ALAckPayload; }> | Readonly<{ type: 'nack'; payload: ALNackPayload; }>
): Promise<ALInboundCommitBundle> {
    const subject = control.type === 'ack'
        ? { msgId: control.payload.ackedMsgId, fromPeerId: control.payload.fromPeerId }
        : { msgId: control.payload.msgId, fromPeerId: control.payload.fromPeerId };
    const surface = await store.readControlDecisionSurface(subject);
    if (surface?.messageOwner === undefined) {
        throw new Error('The relay row must own the child control');
    }
    const read = {
        namespace: store.namespace,
        controlOwners: surface.controlOwners,
        owner: surface.messageOwner,
        pending: surface.pendingAck,
        acks: surface.acks,
        nacks: surface.nacks,
        nowMs: Date.now(),
        // The runtime draws a fresh control id per admission (`control/al-inbound-control-admission.ts`); so does this helper.
        controlMsgId: crypto.randomUUID(),
        traceId: 'trace-child'
    };
    const retention = normalizeALRuntimeStoreRetention();
    const bundle = control.type === 'ack'
        ? toALInboundControlCommitBundle(computeALInboundControlAdmission({ ...read, arrived: [control.payload] }, retention))
        : toALInboundNackCommitBundle(
            computeALInboundNackAdmission(
                { ...read, nack: { ...control.payload, reason: toRelayedNackReason(control.payload.reason) }, gapRoute: undefined },
                retention
            )
        );
    expect(await store.commitBundle(bundle)).toBe('committed');
    return bundle;
}

function toRelayedNackReason(reason: ALNackPayload['reason']): ALRelayedNackReason {
    return isALRelayedNackReason(reason) ? reason : 'before-entry';
}

/** Computes a retried hop copy at the relay, then validates and commits its bundle, as the admission runtime does. */
async function commitRetriedCopy(store: ALInboundAdmissionStore, msg: ALMessage): Promise<ALInboundCommitBundle> {
    const bundle = await computeArrival(store, toRetriedHopCopy(msg), { peer: RELAY_PEER, carrier: 'rtc' });
    expect(validateALInboundCommitBundle(bundle, store.namespace, 'witnessed').left).toBeUndefined();
    expect(await store.commitBundle(bundle)).toBe('committed');
    return bundle;
}

function toSentControls(bundle: ALInboundCommitBundle): readonly (ALParsedControlMessage | undefined)[] {
    return bundle.durableEffects.flatMap((effect) => effect.payload.kind === 'send-control' ? [decodeALControlMessage(effect.payload.msg).right] : []);
}

function toSentControlsNaming(bundle: ALInboundCommitBundle, recipientPeerId: string): readonly ALParsedControlMessage[] {
    return toSentControls(bundle).flatMap((control) =>
        (control?.type === 'ack' || control?.type === 'nack') && control.payload.logicalRecipientPeerId === recipientPeerId ? [control] : []
    );
}

describe('a relay re-forwarding what its children signed on a retried copy', () => {
    it('re-forwards the stored ACK and the stored NACK on a retried copy, the NACK with the child\'s own reason', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenRelayedMessage('re-forwarded');
        const [delivering, entering] = DOWNSTREAM_PEER_IDS;
        const first = await computeArrival(admissionStore, msg, { peer: RELAY_PEER, carrier: 'rtc' });
        expect(await admissionStore.commitBundle(first)).toBe('committed');
        const childAck = await signTestALReceiptControl(await createAvailablePublicationCryptoFixture(), {
            type: 'ack',
            payload: toTestALAckPayload({
                ackedMsgId: 're-forwarded',
                fromPeerId: delivering,
                toPeerId: INBOUND_TEST_SELF_PEER_ID,
                originPeerId: INBOUND_TEST_SENDER_PEER_ID,
                status: 'delivered',
                observedAtEpochMs: 1_111
            })
        });
        const childNack = {
            type: 'nack',
            payload: toTestALNackPayload({
                msgId: 're-forwarded',
                fromPeerId: entering,
                toPeerId: INBOUND_TEST_SELF_PEER_ID,
                originPeerId: INBOUND_TEST_SENDER_PEER_ID,
                reason: 'before-entry',
                observedAtEpochMs: 2_222
            })
        } as const;
        await commitChildControl(admissionStore, childAck);
        await commitChildControl(admissionStore, childNack);

        const retried = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer: RELAY_PEER, carrier: 'rtc' });
        const hop = { fromPeerId: INBOUND_TEST_SELF_PEER_ID, toPeerId: INBOUND_TEST_SENDER_PEER_ID };

        expect(toSentControls(retried)).toEqual(expect.arrayContaining([
            { type: 'ack', payload: { ...childAck.payload, ...hop, carrier: 'rtc' } },
            { type: 'nack', payload: { ...childNack.payload, ...hop } }
        ]));
        expect(toSentControls(retried).filter((control) => control?.type === 'nack')).toHaveLength(1);
    });

    it.each(['ack', 'nack'] as const)(
        're-forwards each distinct statement about one recipient once on a retried copy (a forged %s, then the true ACK)',
        async (forgedType) => {
            const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
            const msg = createFrozenRelayedMessage(`distinct-${forgedType}`);
            const [victim, forger] = DOWNSTREAM_PEER_IDS;
            const first = await computeArrival(admissionStore, msg, { peer: RELAY_PEER, carrier: 'rtc' });
            expect(await admissionStore.commitBundle(first)).toBe('committed');
            const named = {
                fromPeerId: forger,
                toPeerId: INBOUND_TEST_SELF_PEER_ID,
                originPeerId: INBOUND_TEST_SENDER_PEER_ID,
                logicalRecipientPeerId: victim
            };
            const forged = await signTestALReceiptControl(
                await createAvailablePublicationCryptoFixture(),
                forgedType === 'ack'
                    ? { type: 'ack', payload: toTestALAckPayload({ ...named, ackedMsgId: msg.id.msgId, status: 'delivered' }) }
                    : { type: 'nack', payload: toTestALNackPayload({ ...named, msgId: msg.id.msgId, reason: 'before-entry' }) }
            );
            const own = await signTestALReceiptControl(await createAvailablePublicationCryptoFixture(), {
                type: 'ack',
                payload: toTestALAckPayload({ ...named, fromPeerId: victim, ackedMsgId: msg.id.msgId, status: 'delivered' })
            });
            await commitChildControl(admissionStore, forged);
            await commitChildControl(admissionStore, own);

            const retried = await computeArrival(admissionStore, toRetriedHopCopy(msg), { peer: RELAY_PEER, carrier: 'rtc' });
            const hop = { fromPeerId: INBOUND_TEST_SELF_PEER_ID, toPeerId: INBOUND_TEST_SENDER_PEER_ID };

            const sent = toSentControlsNaming(retried, victim);
            expect(sent).toEqual(expect.arrayContaining([
                forged.type === 'ack'
                    ? { type: 'ack', payload: { ...forged.payload, ...hop, carrier: 'rtc' } }
                    : { type: 'nack', payload: { ...forged.payload, ...hop } },
                { type: 'ack', payload: { ...own.payload, ...hop, carrier: 'rtc' } }
            ]));
            expect(sent).toHaveLength(2);
        }
    );

    it('a flooded history never makes the retried copy\'s bundle exceed the commit bundle\'s cap: the relay still answers and retries', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenRelayedMessage('flooded-cap');
        const [victim, forger] = DOWNSTREAM_PEER_IDS;
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, { peer: RELAY_PEER, carrier: 'rtc' }))).toBe('committed');
        const named = { toPeerId: INBOUND_TEST_SELF_PEER_ID, originPeerId: INBOUND_TEST_SENDER_PEER_ID, logicalRecipientPeerId: victim };
        const own = await signTestALReceiptControl(await createAvailablePublicationCryptoFixture(), {
            type: 'ack',
            payload: toTestALAckPayload({ ...named, ackedMsgId: msg.id.msgId, fromPeerId: victim, status: 'delivered' })
        });
        await commitChildControl(admissionStore, own);
        // 300 distinct forged statements, alternating ACKs and `not-subscribed` NACKs, so both histories hold forgeries.
        for (let index = 1; index <= 300; index++) {
            const proof = toTestSignatureProof(index);
            await commitChildControl(
                admissionStore,
                index % 2 === 0
                    ? {
                        type: 'ack',
                        payload: { ...toTestALAckPayload({ ...named, ackedMsgId: msg.id.msgId, fromPeerId: forger, status: 'delivered' }), proof }
                    }
                    : {
                        type: 'nack',
                        payload: { ...toTestALNackPayload({ ...named, msgId: msg.id.msgId, fromPeerId: forger, reason: 'not-subscribed' }), proof }
                    }
            );
        }

        const retried = await commitRetriedCopy(admissionStore, msg);

        expect(retried.durableEffects.length).toBeLessThanOrEqual(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries);
        expect(toSentControlsNaming(retried, INBOUND_TEST_SELF_PEER_ID)).toContainEqual(
            expect.objectContaining({ type: 'ack', payload: expect.objectContaining({ status: 'accepted', toPeerId: INBOUND_TEST_SENDER_PEER_ID }) })
        );
        expect(retried.durableEffects.filter((effect) => effect.payload.kind === 'forward-message')).toHaveLength(1);
        expect(toSentControlsNaming(retried, victim)).toContainEqual({
            type: 'ack',
            payload: { ...own.payload, fromPeerId: INBOUND_TEST_SELF_PEER_ID, toPeerId: INBOUND_TEST_SENDER_PEER_ID, carrier: 'rtc' }
        });
    });

    it('keeps a child\'s own word when the cut falls before it in history order', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenRelayedMessage('own-word-past-cut');
        const [victim, forger] = DOWNSTREAM_PEER_IDS;
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, { peer: RELAY_PEER, carrier: 'rtc' }))).toBe('committed');
        const named = {
            ackedMsgId: msg.id.msgId,
            toPeerId: INBOUND_TEST_SELF_PEER_ID,
            originPeerId: INBOUND_TEST_SENDER_PEER_ID,
            logicalRecipientPeerId: victim
        };
        const hop = { fromPeerId: INBOUND_TEST_SELF_PEER_ID, toPeerId: INBOUND_TEST_SENDER_PEER_ID };
        const toReforwarded = (control: Readonly<{ payload: ALAckPayload; }>) => ({ type: 'ack', payload: { ...control.payload, ...hop, carrier: 'rtc' } });
        // The relay's own effects are its `accepted` ACK and its retried forward, so 254 re-forwards fit: 254 forged ACKs fill
        // that budget in history order, and the recipient's own ACK is the 255th entry of the 256-entry history.
        const reforwardBudget = AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 2;
        const forgeries = Array.from({ length: reforwardBudget }, (_, index) => ({
            type: 'ack' as const,
            payload: { ...toTestALAckPayload({ ...named, fromPeerId: forger, status: 'delivered' }), proof: toTestSignatureProof(index + 1) }
        }));
        for (const forgery of forgeries) {
            await commitChildControl(admissionStore, forgery);
        }
        const own = await signTestALReceiptControl(await createAvailablePublicationCryptoFixture(), {
            type: 'ack',
            payload: toTestALAckPayload({ ...named, fromPeerId: victim, status: 'delivered' })
        });
        await commitChildControl(admissionStore, own);

        const retried = await commitRetriedCopy(admissionStore, msg);

        expect(retried.durableEffects.length).toBeLessThanOrEqual(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries);
        expect(toSentControlsNaming(retried, victim)).toEqual([...forgeries.slice(0, reforwardBudget - 1), own].map(toReforwarded));
    });

    it('Limit: a child that floods distinct forged statements about a recipient evicts its true control from the history, so a retried copy no longer re-forwards it; its first forward had already gone up', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const msg = createFrozenRelayedMessage('flooded');
        const [victim, forger] = DOWNSTREAM_PEER_IDS;
        const first = await computeArrival(admissionStore, msg, { peer: RELAY_PEER, carrier: 'rtc' });
        expect(await admissionStore.commitBundle(first)).toBe('committed');
        const named = {
            ackedMsgId: msg.id.msgId,
            toPeerId: INBOUND_TEST_SELF_PEER_ID,
            originPeerId: INBOUND_TEST_SENDER_PEER_ID,
            logicalRecipientPeerId: victim
        };
        const own = await signTestALReceiptControl(await createAvailablePublicationCryptoFixture(), {
            type: 'ack',
            payload: toTestALAckPayload({ ...named, fromPeerId: victim, status: 'delivered' })
        });
        const toForgery = (index: number) => ({
            type: 'ack' as const,
            payload: { ...toTestALAckPayload({ ...named, fromPeerId: forger, status: 'delivered' }), proof: toTestSignatureProof(index) }
        });
        const hop = { fromPeerId: INBOUND_TEST_SELF_PEER_ID, toPeerId: INBOUND_TEST_SENDER_PEER_ID };
        const toReforwarded = (control: Readonly<{ payload: ALAckPayload; }>) => ({
            type: 'ack',
            payload: { ...control.payload, ...hop, carrier: 'rtc' }
        });
        const limit = AL_MESSAGE_RESOURCE_LIMITS.collectionEntries;
        // The relay's own effects of a retried copy are its `accepted` ACK and its retried forward to the owed child, so 254
        // stored controls fit beside them in one bundle.
        const reforwardBudget = limit - 2;
        const forgeries = Array.from({ length: limit }, (_, index) => toForgery(index + 1));

        const ownBundle = await commitChildControl(admissionStore, own);
        expect(toSentControls(ownBundle)).toContainEqual(toReforwarded(own));
        for (const forgery of forgeries.slice(0, limit - 1)) {
            await commitChildControl(admissionStore, forgery);
        }
        const beforeEviction = await commitRetriedCopy(admissionStore, msg);
        expect(toSentControlsNaming(beforeEviction, victim)).toEqual(
            [own, ...forgeries.slice(0, reforwardBudget - 1)].map(toReforwarded)
        );

        await commitChildControl(admissionStore, forgeries[limit - 1]!);
        const afterEviction = await commitRetriedCopy(admissionStore, msg);
        expect(toSentControlsNaming(afterEviction, victim)).toEqual(forgeries.slice(0, reforwardBudget).map(toReforwarded));
    });
});

/** A recipient of the frozen audience that a layout accepted after the relay's first admission places below it. */
const LATE_PLACED_PEER_ID = 'late-placed';

describe('a receiver relay row complete before a newer layout placed a frozen recipient below the relay (D1126)', () => {
    const msg: ALMessage = {
        ...createRelayedMessage('late-placed'),
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: [...DOWNSTREAM_PEER_IDS, LATE_PLACED_PEER_ID], snapshotVersion: 1 }
    };
    const PLACED_RELAY_PEER = toPlacedPeer(createRelayPeer([...DOWNSTREAM_PEER_IDS, LATE_PLACED_PEER_ID]));

    function toChildAck(childPeerId: string, carrier: ALDeliveryCarrier, message = msg) {
        return {
            type: 'ack',
            payload: toTestALAckPayload({
                ackedMsgId: message.id.msgId,
                fromPeerId: childPeerId,
                toPeerId: INBOUND_TEST_SELF_PEER_ID,
                originPeerId: INBOUND_TEST_SENDER_PEER_ID,
                carrier
            })
        } as const;
    }

    /**
     * The relay's first admission of `message` from `source` over its first layout's children, then each child's ACK,
     * so the row is complete.
     */
    async function createCompleteRelayRow(
        carrier: ALDeliveryCarrier,
        first: Readonly<{ message?: ALMessage; source?: ALInboundMessageRuntime.Source; }> = {}
    ): Promise<ALInboundAdmissionStore> {
        const message = first.message ?? msg;
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const admitted = await computeArrival(admissionStore, message, { peer: RELAY_PEER, carrier, source: first.source });
        expect(await admissionStore.commitBundle(admitted)).toBe('committed');
        for (const childPeerId of DOWNSTREAM_PEER_IDS) {
            await commitChildControl(admissionStore, toChildAck(childPeerId, carrier, message));
        }
        return admissionStore;
    }

    function toWrittenKinds(bundle: ALInboundCommitBundle): readonly string[] {
        return [...bundle.mutations.map((mutation) => mutation.kind), ...bundle.durableEffects.map((effect) => effect.payload.kind)];
    }

    // Pin, green before and after: the WS lane forwards no retried copy, so its read names no retried next hop.
    it('pin: on a lane that forwards no retried copy, answers the parent from the complete row alone, writing no row and forwarding nothing', async () => {
        const store = await createCompleteRelayRow('ws');
        const lane = { ...PLACED_RELAY_PEER, forwardsRetriedCopies: false };

        const bundle = await computeArrival(store, toRetriedHopCopy(msg), { peer: lane, carrier: 'ws' });

        expect(toWrittenKinds(bundle)).not.toEqual(expect.arrayContaining(['set-control-pending']));
        expect(toWrittenKinds(bundle)).not.toEqual(expect.arrayContaining(['set-control-owners']));
        expect(toWrittenKinds(bundle)).not.toEqual(expect.arrayContaining(['forward-message']));
        // Each child's stored ACK again, then the relay's terminal ACK.
        expect(toRepeatedAcks(bundle).map((ack) => ack.status)).toEqual(['delivered', 'delivered', 'subtree-complete']);
    });

    it('widens the row to the hop the newer layout names on the parent\'s retried copy, forwards the copy to it, and admits its ACK', async () => {
        const store = await createCompleteRelayRow('rtc');

        const retried = await computeArrival(store, toRetriedHopCopy(msg), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });

        const widened = retried.mutations.flatMap((mutation) =>
            mutation.kind === 'set-control-pending' && mutation.value.kind === 'pending' ? [mutation.value.value.expectedFromPeerIds] : []
        );
        expect(widened).toEqual([[...DOWNSTREAM_PEER_IDS, LATE_PLACED_PEER_ID]]);
        expect(retried.durableEffects.flatMap((effect) => effect.payload.kind === 'forward-message' ? [effect.payload.retryPeerIds] : []))
            .toEqual([[LATE_PLACED_PEER_ID]]);
        // Each child's stored ACK again, and no terminal ACK while the row waits on the late-placed hop.
        expect(toRepeatedAcks(retried).map((ack) => ack.status)).toEqual(['delivered', 'delivered']);
        expect(validateALInboundCommitBundle(retried, store.namespace, 'witnessed').left).toBeUndefined();
        expect(await store.commitBundle(retried)).toBe('committed');
        const answered = await commitChildControl(store, toChildAck(LATE_PLACED_PEER_ID, 'rtc'));
        // The late-placed child's ACK forwarded up, then the relay's terminal ACK.
        expect(toRepeatedAcks(answered).map((ack) => ack.status)).toEqual(['delivered', 'subtree-complete']);
    });

    /** A relay whose first layout put no child below it: it forwarded nothing and keeps no row for `message`. */
    async function createRowlessRelayStore(message: ALMessage): Promise<ALInboundAdmissionStore> {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const first = await computeArrival(admissionStore, message, { peer: createRelayPeer([]), carrier: 'rtc' });
        expect(await admissionStore.commitBundle(first)).toBe('committed');
        return admissionStore;
    }

    function toOpenedRows(bundle: ALInboundCommitBundle): readonly ALPendingAckSnapshot[] {
        return bundle.mutations.flatMap((mutation) =>
            mutation.kind === 'set-control-pending' && mutation.value.kind === 'pending' ? [mutation.value.value] : []
        );
    }

    it('opens a row for a rowless relay its receipt does not count, stating its own ACK status, and repeats its own ACK to the parent', async () => {
        const unfrozen = createRelayedMessage('rowless-unfrozen');
        const store = await createRowlessRelayStore(unfrozen);

        const retried = await computeArrival(store, toRetriedHopCopy(unfrozen), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });

        // With no frozen audience this peer's own ACK states `delivered` (`toOwnAckStatus`); the opened row ends with it.
        expect(toOpenedRows(retried).map((row) => [row.status, row.expectedFromPeerIds])).toEqual([
            ['delivered', [...DOWNSTREAM_PEER_IDS, LATE_PLACED_PEER_ID]]
        ]);
        // The parent may have lost the relay's own ACK, so it goes again, as it does for a peer that opens no row.
        expect(toRepeatedAcks(retried).map((ack) => [ack.toPeerId, ack.status])).toEqual([[INBOUND_TEST_SENDER_PEER_ID, 'delivered']]);
    });

    /** Every work row of `stores` completed, as the lane leaves them once the first copy was delivered and answered. */
    async function completeAllWork(stores: ALVolatileInboundRuntimeStores): Promise<void> {
        const entries = await Promise.all((await stores.workQueue.getAllKeys()).map((key) => stores.workQueue.getItem(key)));
        const reserved = await stores.workQueue.reserveEntries({
            typeIds: new Set(entries.map((entry) => entry!.typeId)),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: entries.length
        });
        await stores.workQueue.releaseEntries(
            [...reserved.values()].map((entry) => ({ entry, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }))
        );
    }

    // Stated limit (D1218): the volatile lane's 60 s sweep releases an envelope no row owes, and a resend after it has no copy to pass down.
    it.each([
        { relay: 'a relay that kept no row', firstPeer: createRelayPeer([]), childPeerIds: [] },
        { relay: 'a relay whose row is complete', firstPeer: RELAY_PEER, childPeerIds: DOWNSTREAM_PEER_IDS }
    ])('pin: $relay adds no owed hop once the volatile sweep released the envelope, and the next sweep does not throw', async ({ firstPeer, childPeerIds }) => {
        const stores = createVolatileALInboundRuntimeStores({ namespace: 'late-placed-swept' }, undefined);
        const store = stores.admissionStore;
        expect(await store.commitBundle(await computeArrival(store, msg, { peer: firstPeer, carrier: 'rtc' }))).toBe('committed');
        for (const childPeerId of childPeerIds) {
            await commitChildControl(store, toChildAck(childPeerId, 'rtc'));
        }
        await completeAllWork(stores);
        stores.evictExpired();

        const retried = await computeArrival(store, toRetriedHopCopy(msg), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });
        expect(await store.commitBundle(retried)).toBe('committed');

        expect(() => stores.evictExpired()).not.toThrow();
        expect(toOpenedRows(retried)).toEqual([]);
        expect(toForwardedRetryPeerIds(retried)).toEqual([]);
        expect(toRepeatedAcks(retried).at(-1)?.toPeerId).toBe(INBOUND_TEST_SENDER_PEER_ID);
    });

    it('keeps a row opened for a message with no deadline no longer than its envelope, so the sweep between them does not throw', async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
        try {
            const { expiresAtMs: _deadline, ...constraints } = msg.constraints!;
            const unbounded: ALMessage = { ...msg, id: { ...msg.id, msgId: 'late-placed-no-deadline' }, constraints };
            const stores = createVolatileALInboundRuntimeStores({ namespace: 'late-placed-no-deadline' }, undefined);
            const store = stores.admissionStore;
            const first = await computeArrival(store, unbounded, { peer: createRelayPeer([]), carrier: 'rtc' });
            expect(await store.commitBundle(first)).toBe('committed');
            vi.setSystemTime(Date.now() + 8_000);
            const retried = await computeArrival(store, toRetriedHopCopy(unbounded), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });
            expect(await store.commitBundle(retried)).toBe('committed');
            expect(toOpenedRows(retried)).toHaveLength(1);
            await completeAllWork(stores);

            vi.setSystemTime(Date.now() - 8_000 + normalizeALRuntimeStoreRetention(undefined).controlPendingTtlMs + 1_000);
            expect(() => stores.evictExpired()).not.toThrow();
        }
        finally {
            vi.useRealTimers();
        }
    });

    function toForwardedRetryPeerIds(bundle: ALInboundCommitBundle): readonly (readonly string[])[] {
        return bundle.durableEffects.flatMap((effect) =>
            effect.payload.kind === 'forward-message' && effect.payload.retryPeerIds !== undefined ? [effect.payload.retryPeerIds] : []
        );
    }

    it.each(['hop', 'subtree'] as const)('pin: under a %s receipt the parent\'s retried copy widens no row', async (algo) => {
        const hopMsg: ALMessage = { ...msg, qos: { ...msg.qos, ack: { algo } } };
        const { admissionStore: store } = createDefaultInMemoryALInboundRuntimeStores();
        expect(await store.commitBundle(await computeArrival(store, hopMsg, { peer: RELAY_PEER, carrier: 'rtc' }))).toBe('committed');

        const retried = await computeArrival(store, toRetriedHopCopy(hopMsg), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });

        expect(toWrittenKinds(retried)).not.toEqual(expect.arrayContaining(['set-control-pending']));
        expect(toWrittenKinds(retried)).not.toEqual(expect.arrayContaining(['set-control-owners']));
        expect(toForwardedRetryPeerIds(retried).flat()).not.toContain(LATE_PLACED_PEER_ID);
    });

    it.each(['hop', 'subtree'] as const)(
        'passes a copy with a %s receipt on to the hop a layout added since it went over the held one, and answers as before',
        async (algo) => {
            const hopMsg: ALMessage = { ...msg, qos: { ...msg.qos, ack: { algo } } };
            const { admissionStore: store } = createDefaultInMemoryALInboundRuntimeStores();
            expect(await store.commitBundle(await computeArrival(store, hopMsg, { peer: RELAY_PEER, carrier: 'rtc' }))).toBe('committed');
            const readSecondArrival = async (heldRouteServedPeerIds?: readonly string[]) =>
                await computeArrival(store, toRetriedHopCopy(hopMsg), { peer: PLACED_RELAY_PEER, carrier: 'rtc', heldRouteServedPeerIds });

            const resent = await readSecondArrival();
            const judgedAgain = await readSecondArrival(DOWNSTREAM_PEER_IDS);

            expect(toForwardedRetryPeerIds(judgedAgain)).toEqual([[...toForwardedRetryPeerIds(resent).flat(), LATE_PLACED_PEER_ID]]);
            expect(toOpenedRows(judgedAgain)).toEqual([]);
            expect(toRepeatedAcks(judgedAgain).map((ack) => ack.status)).toEqual(toRepeatedAcks(resent).map((ack) => ack.status));
            expect(await store.commitBundle(judgedAgain)).toBe('committed');
        }
    );

    it('pin: a sibling\'s copy widens no row and gets the relay\'s terminal ACK', async () => {
        const store = await createCompleteRelayRow('rtc');

        const sibling = await computeArrival(store, toRetriedHopCopy(msg), {
            peer: PLACED_RELAY_PEER,
            carrier: 'rtc',
            source: toRtcPeerSource('sibling')
        });

        expect(toWrittenKinds(sibling)).not.toEqual(expect.arrayContaining(['set-control-pending']));
        expect(toForwardedRetryPeerIds(sibling)).toEqual([]);
        expect(toRepeatedAcks(sibling).map((ack) => [ack.toPeerId, ack.status])).toEqual([['sibling', 'subtree-complete']]);
    });

    it('widens the row to the late-placed hop on the origin\'s copy that also makes the origin its parent', async () => {
        const store = await createCompleteRelayRow('rtc', { source: toRtcPeerSource('former-parent') });

        const reparented = await computeArrival(store, toRetriedHopCopy(msg), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });

        expect(toOpenedRows(reparented).map((row) => [row.toPeerId, row.expectedFromPeerIds])).toEqual([
            [INBOUND_TEST_SENDER_PEER_ID, [...DOWNSTREAM_PEER_IDS, LATE_PLACED_PEER_ID]]
        ]);
        expect(toForwardedRetryPeerIds(reparented)).toEqual([[LATE_PLACED_PEER_ID]]);
        expect(toRepeatedAcks(reparented).filter((ack) => ack.toPeerId === 'former-parent').map((ack) => ack.status)).toEqual(['subtree-complete']);
        expect(await store.commitBundle(reparented)).toBe('committed');
        const answered = await commitChildControl(store, toChildAck(LATE_PLACED_PEER_ID, 'rtc'));
        expect(toRepeatedAcks(answered).map((ack) => [ack.toPeerId, ack.status])).toEqual([
            [INBOUND_TEST_SENDER_PEER_ID, 'delivered'],
            [INBOUND_TEST_SENDER_PEER_ID, 'subtree-complete']
        ]);
    });

    it('opens a row for a rowless relay its receipt counts, and confirms the relay again on every resend while the row waits', async () => {
        const counted: ALMessage = {
            ...msg,
            targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, LATE_PLACED_PEER_ID], snapshotVersion: 1 }
        };
        const store = await createRowlessRelayStore(counted);

        const first = await computeArrival(store, toRetriedHopCopy(counted), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });
        expect(await store.commitBundle(first)).toBe('committed');
        const second = await computeArrival(store, toRetriedHopCopy(counted), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });

        expect(toOpenedRows(first).map((row) => row.expectedFromPeerIds)).toEqual([[...DOWNSTREAM_PEER_IDS, LATE_PLACED_PEER_ID]]);
        for (const resend of [first, second]) {
            expect(toForwardedRetryPeerIds(resend)).toEqual([[...DOWNSTREAM_PEER_IDS, LATE_PLACED_PEER_ID]]);
            // `accepted` confirms the relay itself without ending the hop its parent waits on, whose subtree still waits.
            expect(toRepeatedAcks(resend).map((ack) => [ack.toPeerId, ack.status])).toEqual([[INBOUND_TEST_SENDER_PEER_ID, 'accepted']]);
        }
    });

    it('answers a sibling\'s copy at once from the row of a relay that delivered the message and that the receipt does not count', async () => {
        const unfrozen = createRelayedMessage('rowless-unfrozen-sibling');
        const store = await createRowlessRelayStore(unfrozen);
        const opened = await computeArrival(store, toRetriedHopCopy(unfrozen), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });
        expect(await store.commitBundle(opened)).toBe('committed');

        const sibling = await computeArrival(store, toRetriedHopCopy(unfrozen), {
            peer: PLACED_RELAY_PEER,
            carrier: 'rtc',
            source: toRtcPeerSource('sibling')
        });

        expect(toRepeatedAcks(sibling).map((ack) => [ack.toPeerId, ack.status])).toEqual([['sibling', 'delivered']]);
    });

    it('opens a row on the origin\'s copy that gives a rowless relay a new parent, never waiting on the former parent', async () => {
        const { admissionStore: store } = createDefaultInMemoryALInboundRuntimeStores();
        const formerParent = DOWNSTREAM_PEER_IDS[0];
        const first = await computeArrival(store, msg, { peer: createRelayPeer([]), carrier: 'rtc', source: toRtcPeerSource(formerParent) });
        expect(await store.commitBundle(first)).toBe('committed');

        const reparented = await computeArrival(store, toRetriedHopCopy(msg), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });

        expect(toOpenedRows(reparented).map((row) => [row.toPeerId, row.expectedFromPeerIds])).toEqual([
            [INBOUND_TEST_SENDER_PEER_ID, [DOWNSTREAM_PEER_IDS[1], LATE_PLACED_PEER_ID]]
        ]);
    });

    it('pin: a rowless relay opens no row for a copy from a peer other than the one it first admitted the message from', async () => {
        const unfrozen = createRelayedMessage('rowless-other-peer');
        const store = await createRowlessRelayStore(unfrozen);

        const retried = await computeArrival(store, toRetriedHopCopy(unfrozen), {
            peer: PLACED_RELAY_PEER,
            carrier: 'rtc',
            source: toRtcPeerSource('other-peer')
        });

        expect(toOpenedRows(retried)).toEqual([]);
        expect(toForwardedRetryPeerIds(retried)).toEqual([]);
        expect(toRepeatedAcks(retried).map((ack) => [ack.toPeerId, ack.status])).toEqual([['other-peer', 'delivered']]);
    });

    it('pin: a second retried copy widens nothing more and forwards again to the hop the widened row still waits on', async () => {
        const store = await createCompleteRelayRow('rtc');
        const first = await computeArrival(store, toRetriedHopCopy(msg), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });
        expect(await store.commitBundle(first)).toBe('committed');

        const second = await computeArrival(store, toRetriedHopCopy(msg), { peer: PLACED_RELAY_PEER, carrier: 'rtc' });

        expect(toWrittenKinds(second)).not.toEqual(expect.arrayContaining(['set-control-pending']));
        expect(toWrittenKinds(second)).not.toEqual(expect.arrayContaining(['set-control-owners']));
        expect(toForwardedRetryPeerIds(second)).toEqual([[LATE_PLACED_PEER_ID]]);
    });
});
