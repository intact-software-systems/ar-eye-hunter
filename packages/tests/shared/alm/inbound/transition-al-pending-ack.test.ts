import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    decodeALControlMessage,
    type ALAckPayload,
    type ALAckStatus,
    type ALNackPayload,
    type ALPendingAckSnapshot
} from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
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
import {
    computeALInboundBufferedReleasePlanningObservations,
    computeALInboundPlanningObservations
} from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import {
    toALReceiptAckSubject,
    toALReceiptStatementHistory
} from '@shared/alm/inbound/control/is-al-same-receipt-statement.ts';
import { readALInboundEffectFacts } from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import {
    acceptALPendingAckPayload,
    trackALPendingAckSnapshot,
    type ALPendingAckTransition
} from '@shared/alm/inbound/transition-al-pending-ack.ts';

import { INBOUND_TEST_EFFECT_PREPARATION } from '../inbound-runtime-test-fixture.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toTestALAckPayload, toTestSignatureProof } from '../../../al-control-test-payloads.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const DIRECTOR_SOURCE: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: 'relay' };
const DIRECTOR_CHILD_PEER_IDS = ['leaf-a', 'leaf-b'];
/** The director plans as a member of the room whose overlay leads on to its two children. */
const planAsDirector: ALInboundPlanner = (msg, _source, observations) =>
    planALMessageHandling(msg, {
        ...observations,
        selfPeerId: 'director',
        fromPeerId: 'relay',
        connectedPeerIds: ['relay', ...DIRECTOR_CHILD_PEER_IDS],
        groupMemberPeerIds: ['origin', 'relay', 'director', ...DIRECTOR_CHILD_PEER_IDS],
        overlayNeighborPeerIds: DIRECTOR_CHILD_PEER_IDS
    });

interface SentAck {
    readonly toPeerId: string;
    readonly logicalRecipientPeerId: string;
    readonly status: ALAckStatus;
}

const RELAY_ROW: ALPendingAckSnapshot = {
    toPeerId: 'origin',
    status: 'subtree-complete',
    localReady: true,
    expectedFromPeerIds: ['child-relay', 'leaf'],
    ackedFromPeerIds: [],
    outsideAudiencePeerIds: [],
    carrier: 'rtc'
};

describe('inbound pending ACK transition', () => {
    it('relays an ACK a child relay forwards without completing that hop', () => {
        const transition = acceptAck({
            current: RELAY_ROW,
            acks: [],
            nacks: [],
            ack: toChildAck('child-relay', 'grandchild', 'delivered')
        });

        expect(transition.relayedRecipientPeerIds).toEqual(['grandchild']);
        expect(transition.pending?.ackedFromPeerIds).toEqual([]);
        expect(transition.completed).toBeUndefined();
    });

    it('completes once every child hop sent its own completion ACK, and only once', () => {
        const afterRelay = acceptAck({
            current: { ...RELAY_ROW, ackedFromPeerIds: ['leaf'] },
            acks: [],
            nacks: [],
            ack: toChildAck('child-relay', 'child-relay', 'subtree-complete')
        });
        const late = acceptAck({
            current: afterRelay.pending,
            acks: [],
            nacks: [],
            ack: toChildAck('child-relay', 'grandchild', 'delivered')
        });

        expect(afterRelay.completed).toMatchObject({ msgId: 'message', toPeerId: 'origin', status: 'subtree-complete' });
        // A child ACK that overtook its own subtree still reaches the origin, but completes nothing again.
        expect(late.relayedRecipientPeerIds).toEqual(['grandchild']);
        expect(late.completed).toBeUndefined();
    });

    it('waits for its own local delivery before completing', () => {
        const transition = trackALPendingAckSnapshot({
            msgId: 'message',
            current: undefined,
            toPeerId: 'origin',
            status: 'subtree-complete',
            expectedFromPeerIds: [],
            localReady: false,
            expireAtTimestamp: undefined,
            carrier: 'rtc',
            upwardAudiencePeerIds: undefined
        });

        expect(transition.pending).toMatchObject({ localReady: false, expectedFromPeerIds: [] });
        expect(transition.completed).toBeUndefined();
    });

    it('reads a forwarded not-subscribed hop-end as implying its NACK without completing the forwarding hop', () => {
        const transition = acceptAck({
            current: { ...RELAY_ROW, upwardAudiencePeerIds: ['grandchild'] },
            acks: [],
            nacks: [],
            ack: toChildAck('child-relay', 'grandchild', 'subtree-complete-not-subscribed')
        });

        expect(transition.relayedOutsidePeerIds).toEqual(['grandchild']);
        expect(transition.relayedRecipientPeerIds).toEqual([]);
        expect(transition.pending).toMatchObject({ ackedFromPeerIds: [], outsideAudiencePeerIds: ['grandchild'] });
        expect(transition.completed).toBeUndefined();
    });

    it('relays a second statement about one recipient under another proof, and never the same statement twice', () => {
        const current = { ...RELAY_ROW, upwardAudiencePeerIds: ['X'] };
        const first = { ...toChildAck('child-relay', 'X', 'delivered'), proof: toTestSignatureProof(1) };
        const second = { ...first, proof: toTestSignatureProof(2) };

        expect(acceptAck({ current, acks: [first], nacks: [], ack: second }).relayedRecipientPeerIds)
            .toEqual(['X']);
        expect(acceptAck({ current, acks: [first, second], nacks: [], ack: { ...first } }).relayedRecipientPeerIds)
            .toEqual([]);
    });

    it('records a recipient outside once whichever distinct statements imply it', () => {
        const first = { ...toChildAck('child-relay', 'X', 'subtree-complete-not-subscribed'), proof: toTestSignatureProof(1) };
        const second = { ...first, proof: toTestSignatureProof(2) };

        const afterFirst = acceptAck({
            current: { ...RELAY_ROW, upwardAudiencePeerIds: ['X'] },
            acks: [],
            nacks: [],
            ack: first
        });
        const afterSecond = acceptAck({ current: afterFirst.pending, acks: [first], nacks: [], ack: second });

        expect([afterFirst.relayedOutsidePeerIds, afterSecond.relayedOutsidePeerIds]).toEqual([['X'], ['X']]);
        expect(afterSecond.pending?.outsideAudiencePeerIds).toEqual(['X']);
    });
});

describe('a logical recipient that relays a group-leader send', () => {
    it('confirms itself at once beside the row that waits on its children', async () => {
        const bundle = await computeDirectorAdmission();

        expect(toSentAcks(bundle)).toEqual([{ toPeerId: 'relay', logicalRecipientPeerId: 'director', status: 'accepted' }]);
        expect(readPendingRow(bundle)).toMatchObject({
            toPeerId: 'relay',
            localReady: true,
            expectedFromPeerIds: DIRECTOR_CHILD_PEER_IDS,
            ackedFromPeerIds: [],
            outsideAudiencePeerIds: []
        });
    });

    it('still ends its own hop with its terminal ACK once every child completed', async () => {
        const bundle = await computeDirectorAdmission();

        const completed = acceptChildCompletions(readPendingRow(bundle), DIRECTOR_CHILD_PEER_IDS);

        expect(completed.relayedRecipientPeerIds).toEqual([]);
        expect(completed.completed).toMatchObject({ toPeerId: 'relay', status: 'subtree-complete' });
    });

    it('confirms itself once the predecessor an ordering gap waited on releases its buffered copy', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const waiting = await computeDirectorArrival(admissionStore, createLeaderSend(2));
        expect(toSentAcks(waiting)).toEqual([]);
        expect(await admissionStore.commitBundle(waiting)).toBe('committed');
        expect(await admissionStore.commitBundle(await computeDirectorArrival(admissionStore, createLeaderSend(1))))
            .toBe('committed');

        const release = await computeDirectorRelease(admissionStore, readBufferedSnapshot(waiting));

        expect(toSentAcks(release)).toEqual([{ toPeerId: 'relay', logicalRecipientPeerId: 'director', status: 'accepted' }]);
        expect(release.localDelivery).toBeDefined();
    });

    it('relays no ACK of a child outside the frozen audience upward, only its own terminal ACK', async () => {
        const bundle = await computeDirectorAdmission();
        let current = readPendingRow(bundle);
        const relayed = [];
        const completions = [];

        for (const childPeerId of DIRECTOR_CHILD_PEER_IDS) {
            const transition = acceptAck({
                current,
                acks: [],
                nacks: [],
                ack: { ...toChildAck(childPeerId, childPeerId, 'subtree-complete'), toPeerId: 'director' }
            });
            relayed.push(...transition.relayedRecipientPeerIds, ...transition.relayedOutsidePeerIds);
            completions.push(...(transition.completed === undefined ? [] : [transition.completed.status]));
            current = transition.pending!;
        }

        expect(relayed).toEqual([]);
        expect(completions).toEqual(['subtree-complete']);
    });
});

/** The director's first admission of a leader send frozen to it, arriving from its parent with two children below. */
async function computeDirectorAdmission(): Promise<ALInboundCommitBundle> {
    const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
    return await computeDirectorArrival(admissionStore, createLeaderSend());
}

async function computeDirectorArrival(admissionStore: ALInboundAdmissionStore, msg: ALMessage): Promise<ALInboundCommitBundle> {
    const nowMs = Date.now();
    const read = await admissionStore.readIncomingMessage({
        selfPeerId: 'director',
        orderingObserver: 'addressed',
        msg,
        source: DIRECTOR_SOURCE,
        nowMs,
        prePlan: planAsDirector(msg, DIRECTOR_SOURCE, { nowMs, copy: 'arriving' })
    });
    return computeALInboundAdmission({
        read,
        plan: planAsDirector(msg, DIRECTOR_SOURCE, computeALInboundPlanningObservations(read)),
        facts: readALInboundEffectFacts(nowMs, { ...INBOUND_TEST_EFFECT_PREPARATION, selfPeerId: 'director' }, () => AL_GAP_NACK_RELAY_HOP_LIMIT),
        canForward: true,
        recordedParentPresent: true,
        gapRenewalStretch: 1,
        retriedCopyNextHopPeerIds: []
    });
}

/** The director's release of the copy an ordering gap buffered, planned as the ordered delivery worker plans it. */
async function computeDirectorRelease(
    admissionStore: ALInboundAdmissionStore,
    buffered: Readonly<{ trackKey: string; seq: number; }>
): Promise<ReturnType<typeof computeALInboundBufferedRelease>> {
    const nowMs = Date.now();
    const read = await admissionStore.readBufferedRelease({ ...buffered, nowMs });
    if (read === undefined) {
        throw new Error('The buffered copy must wait for its release');
    }
    return computeALInboundBufferedRelease({
        orderingObserver: 'addressed',
        read,
        plan: planAsDirector(read.snapshot.msg, read.source, computeALInboundBufferedReleasePlanningObservations(read)),
        facts: readALInboundEffectFacts(nowMs, { ...INBOUND_TEST_EFFECT_PREPARATION, selfPeerId: 'director' }, () => AL_GAP_NACK_RELAY_HOP_LIMIT)
    });
}

function createLeaderSend(seq?: number): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'origin',
            route: { topicId: 'room.director', resourceId: `shot-${seq ?? 'unordered'}`, contextId: ROOM.groupId },
            groupRef: ROOM,
            typeId: 'room.director.intent.v1',
            resource: {},
            options: { ack: 'group-leader', reliability: 'at-least-once', ttlMs: 60_000, ...(seq === undefined ? {} : { seq }) }
        }
    );
    return { ...message, targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['director'], snapshotVersion: 1 } };
}

function toSentAcks(bundle: ALInboundCommitBundle): readonly SentAck[] {
    return bundle.durableEffects.flatMap((effect): SentAck[] => {
        const control = effect.payload.kind === 'send-control' ? decodeALControlMessage(effect.payload.msg).right : undefined;
        return control?.type === 'ack'
            ? [{
                toPeerId: control.payload.toPeerId,
                logicalRecipientPeerId: control.payload.logicalRecipientPeerId,
                status: control.payload.status
            }]
            : [];
    });
}

function readBufferedSnapshot(bundle: ALInboundCommitBundle): Readonly<{ trackKey: string; seq: number; }> {
    const buffered = bundle.mutations.find((mutation) => mutation.kind === 'set-buffered');
    if (buffered?.kind !== 'set-buffered') {
        throw new Error('The admission buffered no copy');
    }
    return buffered.snapshot;
}

function readPendingRow(bundle: ALInboundCommitBundle): ALPendingAckSnapshot {
    const row = bundle.mutations.find((mutation) => mutation.kind === 'set-control-pending');
    if (row?.kind !== 'set-control-pending' || row.value.kind !== 'pending') {
        throw new Error('The admission wrote no pending ACK row');
    }
    return row.value.value;
}

/** Each child ends its own empty subtree: none of them is in the audience. */
/** `ack` accepted by a row that admitted `acks` and `nacks` before. */
function acceptAck({ current, acks, nacks, ack }: {
    readonly current: ALPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
    readonly ack: ALAckPayload;
}): ALPendingAckTransition {
    return acceptALPendingAckPayload({
        current,
        history: toALReceiptStatementHistory(acks, nacks),
        ack: toALReceiptAckSubject(ack)
    });
}

function acceptChildCompletions(pending: ALPendingAckSnapshot, childPeerIds: readonly string[]): ALPendingAckTransition {
    let transition: ALPendingAckTransition = {
        pending,
        completed: undefined,
        relayedRecipientPeerIds: [],
        relayedOutsidePeerIds: []
    };
    for (const childPeerId of childPeerIds) {
        transition = acceptAck({
            current: transition.pending,
            acks: [],
            nacks: [],
            ack: { ...toChildAck(childPeerId, childPeerId, 'subtree-complete'), toPeerId: 'director' }
        });
    }
    return transition;
}

function toChildAck(fromPeerId: string, logicalRecipientPeerId: string, status: ALAckStatus): ALAckPayload {
    return toTestALAckPayload({
        ackedMsgId: 'message',
        fromPeerId,
        toPeerId: 'relay',
        originPeerId: 'origin',
        logicalRecipientPeerId,
        carrier: 'rtc',
        status,
        observedAtEpochMs: 1
    });
}
