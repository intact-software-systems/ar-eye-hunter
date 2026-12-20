import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALServerControlMessage } from '@shared/al-contracts/al-control-type-ids.ts';
import {
    decodeALControlMessage,
    type ALPeerControlMessage
} from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import {
    computeALInboundAdmission,
    computeALInboundBufferedRelease
} from '@shared/alm/inbound/admission/compute-al-inbound-admission.ts';
import type {
    ALInboundAdmissionStore,
    ALInboundCommitBundle,
    ALInboundPlanner
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { computeALInboundPlanningObservations } from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { readALInboundEffectFacts } from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import { toRtcPublicationHandlingPlan } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import { Either } from '@shared/resilience/Either.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import {
    INBOUND_TEST_EFFECT_PREPARATION,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID
} from '../inbound-runtime-test-fixture.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const DOWNSTREAM_PEER_IDS = ['downstream-1', 'downstream-2'];
const RTC_SOURCE: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID };

interface ReceivingPeer {
    readonly planner: ALInboundPlanner;
    readonly canForward: boolean;
}

/** The policy's plan of a peer the publication admission found frozen into the audience but not subscribed. */
function toNotSubscribedPeer(connected: readonly string[]): ReceivingPeer {
    return {
        planner: (msg, _source, observations) =>
            toRtcPublicationHandlingPlan(
                planALMessageHandling(msg, {
                    ...observations,
                    selfPeerId: INBOUND_TEST_SELF_PEER_ID,
                    fromPeerId: INBOUND_TEST_SENDER_PEER_ID,
                    connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID, ...connected],
                    groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID, ...connected],
                    overlayNeighborPeerIds: connected
                }),
                Either.ofRight({ delivery: 'forward-not-subscribed' }),
                INBOUND_TEST_SENDER_PEER_ID
            ),
        canForward: connected.length > 0
    };
}

/** The policy's own plan of a subscribed leaf that is connected to the sender alone. */
const SUBSCRIBED_LEAF: ReceivingPeer = {
    planner: (msg, _source, observations) =>
        planALMessageHandling(msg, {
            ...observations,
            selfPeerId: INBOUND_TEST_SELF_PEER_ID,
            fromPeerId: INBOUND_TEST_SENDER_PEER_ID,
            connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID],
            groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID]
        }),
    canForward: false
};

const NOT_SUBSCRIBED_LEAF = toNotSubscribedPeer([]);
const NOT_SUBSCRIBED_RELAY = toNotSubscribedPeer(DOWNSTREAM_PEER_IDS);

/** A receipted room multicast whose frozen audience names this peer and the peers below it. */
function createFrozenReceiptedMessage(msgId: string, options: Readonly<{ seq?: number; }> = {}): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: 'room.feed', resourceId: msgId, contextId: 'room' },
            groupRef: ROOM,
            typeId: 'room.feed.v1',
            resource: { text: msgId },
            options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 60_000, seq: options.seq }
        }
    );
    return {
        ...message,
        id: { ...message.id, msgId },
        targets: {
            mode: 'multicast',
            groupRef: ROOM,
            recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS],
            snapshotVersion: 1
        }
    };
}

async function computeArrival(
    store: ALInboundAdmissionStore,
    msg: ALMessage,
    peer: ReceivingPeer
): Promise<ALInboundCommitBundle> {
    const nowMs = Date.now();
    const read = await store.readIncomingMessage({
        selfPeerId: INBOUND_TEST_SELF_PEER_ID,
        orderingObserver: 'addressed',
        msg,
        source: RTC_SOURCE,
        nowMs,
        prePlan: peer.planner(msg, RTC_SOURCE, { nowMs, copy: 'arriving' })
    });
    return computeALInboundAdmission({
        read,
        plan: peer.planner(msg, RTC_SOURCE, computeALInboundPlanningObservations(read)),
        facts: readALInboundEffectFacts(nowMs, INBOUND_TEST_EFFECT_PREPARATION, () => AL_GAP_NACK_RELAY_HOP_LIMIT),
        canForward: peer.canForward,
        recordedParentPresent: true,
        gapRenewalStretch: 1,
        retriedCopyNextHopPeerIds: []
    });
}

async function computeArrivals(msg: ALMessage, peer: ReceivingPeer): Promise<readonly ALInboundCommitBundle[]> {
    const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
    const first = await computeArrival(admissionStore, msg, peer);
    expect(await admissionStore.commitBundle(first)).toBe('committed');
    const retried: ALMessage = { ...msg, forwarding: { nextHopPeerIds: [INBOUND_TEST_SELF_PEER_ID] } };
    return [first, await computeArrival(admissionStore, retried, peer)];
}

function toControls(bundle: ALInboundCommitBundle): readonly ALPeerControlMessage[] {
    return bundle.durableEffects.flatMap((effect) => {
        const control = effect.payload.kind === 'send-control' ? decodeALControlMessage(effect.payload.msg).right : undefined;
        return control === undefined || isALServerControlMessage(control) ? [] : [control];
    });
}

const SELF_NOT_SUBSCRIBED = {
    type: 'nack',
    payload: expect.objectContaining({
        fromPeerId: INBOUND_TEST_SELF_PEER_ID,
        toPeerId: INBOUND_TEST_SENDER_PEER_ID,
        logicalRecipientPeerId: INBOUND_TEST_SELF_PEER_ID,
        reason: 'not-subscribed'
    })
};

/** The hop completion of a peer that delivered nothing: it ends its hop and confirms no recipient. */
const SELF_HOP_COMPLETED = {
    type: 'ack',
    payload: expect.objectContaining({
        fromPeerId: INBOUND_TEST_SELF_PEER_ID,
        toPeerId: INBOUND_TEST_SENDER_PEER_ID,
        logicalRecipientPeerId: INBOUND_TEST_SELF_PEER_ID,
        status: 'subtree-complete-not-subscribed'
    })
};

describe('a frozen recipient that is not subscribed', () => {
    it('answers its hop not-subscribed as a leaf and ends its hop with an ACK that confirms nothing, delivering nothing', async () => {
        const [first] = await computeArrivals(createFrozenReceiptedMessage('leaf'), NOT_SUBSCRIBED_LEAF);

        expect(toControls(first!)).toEqual([SELF_NOT_SUBSCRIBED, SELF_HOP_COMPLETED]);
        expect(first!.durableEffects.map((effect) => effect.payload.kind)).toEqual(['send-control', 'send-control']);
    });

    it('answers not-subscribed as a relay and forwards, keeping a row whose terminal ACK confirms nothing', async () => {
        const [first] = await computeArrivals(createFrozenReceiptedMessage('relay'), NOT_SUBSCRIBED_RELAY);
        const row = first!.mutations.find((mutation) => mutation.kind === 'set-control-pending');

        expect(toControls(first!)).toEqual([SELF_NOT_SUBSCRIBED]);
        expect(first!.durableEffects.map((effect) => effect.payload.kind)).toEqual(['send-control', 'forward-message']);
        expect(row?.kind === 'set-control-pending' && row.value.value).toMatchObject({
            status: 'subtree-complete-not-subscribed',
            localReady: true,
            expectedFromPeerIds: DOWNSTREAM_PEER_IDS,
            outsideAudiencePeerIds: []
        });
    });

    it('answers a retried copy as a leaf not-subscribed again and ends its hop again, never confirming itself', async () => {
        const [, retried] = await computeArrivals(createFrozenReceiptedMessage('retried-leaf'), NOT_SUBSCRIBED_LEAF);

        expect(toControls(retried!)).toEqual([SELF_NOT_SUBSCRIBED, SELF_HOP_COMPLETED]);
    });

    it('answers a retried copy as a relay still waiting on its children not-subscribed again and forwards it on', async () => {
        const [, retried] = await computeArrivals(createFrozenReceiptedMessage('retried-relay'), NOT_SUBSCRIBED_RELAY);

        expect(toControls(retried!)).toEqual([SELF_NOT_SUBSCRIBED]);
        expect(retried!.durableEffects.map((effect) => effect.payload.kind)).toEqual(['send-control', 'forward-message']);
    });
});

describe('the gap request number an arrival states', () => {
    it('numbers a gap admission\'s NACK and its repair request 1', async () => {
        const [first] = await computeArrivals(createFrozenReceiptedMessage('gap', { seq: 3 }), SUBSCRIBED_LEAF);

        expect(toControls(first!)).toEqual(expect.arrayContaining([
            { type: 'nack', payload: expect.objectContaining({ reason: 'gap', gapRequestNumber: 1 }) },
            { type: 'repair', payload: expect.objectContaining({ reason: 'missing-seq', gapRequestNumber: 1 }) }
        ]));
    });

    it('states no number on an expired NACK', async () => {
        const message = createFrozenReceiptedMessage('expired');
        const expired: ALMessage = { ...message, constraints: { ...message.constraints, expiresAtMs: 1 } };
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const bundle = await computeArrival(admissionStore, expired, SUBSCRIBED_LEAF);
        const nacks = toControls(bundle).filter((control) => control.type === 'nack');

        expect(nacks).toEqual([{ type: 'nack', payload: expect.objectContaining({ reason: 'expired' }) }]);
        expect(nacks[0]!.payload).not.toHaveProperty('gapRequestNumber');
    });
});

// R20 case 3, after the completion: the owner row a release rewrites states whether it hands the application the
// message. A planner that is not told of the supersedence plans a delivery the release itself finds superseded.
describe('the owner row a buffered release writes', () => {
    function toLatestWins(message: ALMessage, replacesMsgId?: string): ALMessage {
        return {
            ...message,
            qos: { ...message.qos, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'feed-latest', replacesMsgId } } }
        };
    }

    it('states that a release its supersedence key replaced since the hold delivers nothing', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = toLatestWins(createFrozenReceiptedMessage('superseded-held', { seq: 2 }));
        const arrivals = [
            held,
            toLatestWins(createFrozenReceiptedMessage('superseded-replacing'), held.id.msgId),
            createFrozenReceiptedMessage('superseded-predecessor', { seq: 1 })
        ];
        for (const msg of arrivals) {
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, SUBSCRIBED_LEAF))).toBe('committed');
        }
        const nowMs = Date.now();
        const read = await admissionStore.readBufferedRelease({ trackKey: toALOrderingTrackKey(held)!, seq: 2, nowMs });

        const release = computeALInboundBufferedRelease({
            orderingObserver: 'addressed',
            read: read!,
            plan: SUBSCRIBED_LEAF.planner(held, RTC_SOURCE, { nowMs, copy: 'admitted' }),
            facts: readALInboundEffectFacts(nowMs, INBOUND_TEST_EFFECT_PREPARATION, () => AL_GAP_NACK_RELAY_HOP_LIMIT)
        });

        expect(release.localDelivery).toBeUndefined();
        expect(release.mutations.find((mutation) => mutation.kind === 'set-msg-owner')).toMatchObject({
            value: { msgId: 'superseded-held', deliveredLocally: false }
        });
    });
});
