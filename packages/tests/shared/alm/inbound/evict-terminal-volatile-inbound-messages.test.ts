import { describe, expect, it, vi } from 'vitest';

import { createTestALInboundControlAdmission } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import { createBrowserALVolatileInboundRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { newALBroadcastMessage, newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import {
    decodeALInboundEvictedOrderingTracks,
    type ALInboundEvictedOrderingTrack
} from '@shared/alm/inbound/admission/al-inbound-evicted-ordering-tracks.ts';
import { computeALInboundAdmission } from '@shared/alm/inbound/admission/compute-al-inbound-admission.ts';
import { AL_INBOUND_MAX_ORDERING_TRACKS } from '@shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import { evictTerminalVolatileInboundMessages } from '@shared/alm/inbound/admission/evict-terminal-volatile-inbound-messages.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionStore,
    ALInboundPlanner
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { computeALInboundPlanningObservations } from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { readALInboundEffectFacts } from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import { AL_VOLATILE_SESSION_LIMITS, ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';
import {
    createInboundTestBackendStores,
    createInboundTestMessage,
    createInboundTestRuntime,
    INBOUND_TEST_EFFECT_PREPARATION,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE
} from '../inbound-runtime-test-fixture.ts';

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };
const CHILD_PEER_IDS = ['child-1', 'child-2'];
const RTC_SOURCE: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID };

/** The compiler names here every mutation the store applies, so a new one fails the type check until the test commits it. */
const STORE_MUTATION_KINDS = {
    'mark-msg-owner-undelivered': true,
    'mark-terminal-volatile-msg-owner': true,
    'set-msg-owner': true,
    'set-inbound-message': true,
    'set-dedup': true,
    'set-claim': true,
    'set-ordering': true,
    'set-supersedence-latest': true,
    'set-supersedence-replacement': true,
    'set-control-acks': true,
    'set-control-nacks': true,
    'set-control-pending': true,
    'set-control-owners': true,
    'set-buffered': true,
    'set-delivery-progress': true,
    'delete-buffered': true
} satisfies Record<ALInboundAdmissionMutation['kind'], true>;

describe('the volatile inbound sweep', () => {
    it('releases the finished envelopes of a browser session that ordered one track more than its cap', async () => {
        const volatileStores = createBrowserALVolatileInboundRuntimeStores(
            'browser-session-inbound:past-cap',
            new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS),
            { storage: () => {}, nowMs: Date.now, workNowMs: Date.now }
        );
        const { runtime, queueEngine, delivered } = createInboundTestRuntime({
            carrier: 'ws',
            stores: createDefaultInMemoryALInboundRuntimeStores({ namespace: 'past-cap-durable' }),
            volatileStores,
            effectWorkerId: 'al-inbound:past-cap'
        });
        const messages = Array.from({ length: AL_INBOUND_MAX_ORDERING_TRACKS + 1 }, (_, track) => createTrackMessage(`track-${track}`, 1));
        await runtime.ready();
        for (const message of messages) {
            expect((await runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE)).right).toEqual({ kind: 'admitted' });
        }
        await expect.poll(async () => {
            await queueEngine.runOnce();
            return delivered.length;
        }, { timeout: 10_000 }).toBe(messages.length);
        expect(await countHeldEnvelopes(volatileStores.admissionStore, messages)).toBe(messages.length);

        volatileStores.evictExpired();

        expect(await countHeldEnvelopes(volatileStores.admissionStore, messages)).toBe(0);
    }, 20_000);

    it('accepts the rows of every admission mutation and keeps the row of evicted tracks', async () => {
        const store = createSweptStore();
        const relayed = createRelayedMessage();

        await store.admit(createExclusiveRoomMessage(), INBOUND_TEST_SOURCE);
        for (
            const message of [
                createInboundTestMessage({ msgId: 'latest', supersedenceKey: 'cursor' }),
                createInboundTestMessage({ msgId: 'newer', supersedenceKey: 'cursor' }),
                createInboundTestMessage({ msgId: 'held', seq: 2, supersedenceKey: 'position' }),
                createInboundTestMessage({ msgId: 'replacing-held', seq: 3, supersedenceKey: 'position' }),
                createTrackMessage('second-track', 1),
                createTrackMessage('third-track', 1)
            ]
        ) {
            await store.admit(message, INBOUND_TEST_SOURCE);
        }
        await store.admit(relayed, RTC_SOURCE);
        await store.admitControl(createChildAcknowledgement(relayed, CHILD_PEER_IDS[0]));
        await store.admitControl(createChildOutsideNack(relayed, CHILD_PEER_IDS[1]));

        expect([...store.committedKinds].sort()).toEqual(Object.keys(STORE_MUTATION_KINDS).sort());
        // The cap's pass writes this row beside the mutations, so the list above does not name it.
        expect(await store.readEvictedTracks()).not.toHaveLength(0);
    });
});

interface SweptStore {
    readonly committedKinds: ReadonlySet<ALInboundAdmissionMutation['kind']>;
    admit(message: ALMessage, source: ALInboundMessageRuntime.Source): Promise<void>;
    admitControl(control: ALMessage): Promise<void>;
    readEvictedTracks(): Promise<readonly ALInboundEvictedOrderingTrack[]>;
}

/** A volatile store past a cap of one ordering track, swept after every commit, so each row a commit writes meets a sweep. */
function createSweptStore(): SweptStore {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
    const { stores } = createInboundTestBackendStores({
        namespace: 'swept',
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver(),
        backend,
        durability: 'volatile',
        maxOrderingTracks: 1
    });
    const { admissionStore } = stores;
    const committedKinds = new Set<ALInboundAdmissionMutation['kind']>();
    const commitBundle = admissionStore.commitBundle.bind(admissionStore);
    vi.spyOn(admissionStore, 'commitBundle').mockImplementation(async (bundle) => {
        bundle.mutations.forEach((mutation) => committedKinds.add(mutation.kind));
        return await commitBundle(bundle);
    });
    const control = createTestALInboundControlAdmission({
        ...stores,
        carrier: 'rtc',
        nowMs: Date.now,
        newControlId: crypto.randomUUID.bind(crypto)
    });
    return {
        committedKinds,
        admit: async (message, source) => {
            expect(await commitAdmission(admissionStore, message, source)).toBe('committed');
            evictTerminalVolatileInboundMessages(backend, admissionStore.namespace);
        },
        admitControl: async (message) => {
            expect((await control.admit(message, RTC_SOURCE)).kind).toBe('committed');
            evictTerminalVolatileInboundMessages(backend, admissionStore.namespace);
        },
        readEvictedTracks: async () => await backend.read(`${admissionStore.namespace}:ordering-evicted`, decodeALInboundEvictedOrderingTracks) ?? []
    };
}

/** The admission's own read, plan and bundle, at a relay with two child peers. */
async function commitAdmission(
    admissionStore: ALInboundAdmissionStore,
    message: ALMessage,
    source: ALInboundMessageRuntime.Source
): Promise<'committed' | 'conflict' | 'expired'> {
    const nowMs = Date.now();
    const read = await admissionStore.readIncomingMessage({
        selfPeerId: INBOUND_TEST_SELF_PEER_ID,
        orderingObserver: 'addressed',
        msg: message,
        source,
        nowMs,
        prePlan: planAtRelay(message, source, { nowMs, copy: 'arriving' })
    });
    return await admissionStore.commitBundle(computeALInboundAdmission({
        read,
        plan: planAtRelay(message, source, computeALInboundPlanningObservations(read)),
        facts: readALInboundEffectFacts(nowMs, INBOUND_TEST_EFFECT_PREPARATION, () => AL_GAP_NACK_RELAY_HOP_LIMIT),
        canForward: true,
        recordedParentPresent: true,
        gapRenewalStretch: 1,
        retriedCopyNextHopPeerIds: []
    }));
}

const planAtRelay: ALInboundPlanner = (message, _source, observations) =>
    planALMessageHandling(message, {
        ...observations,
        selfPeerId: INBOUND_TEST_SELF_PEER_ID,
        fromPeerId: INBOUND_TEST_SENDER_PEER_ID,
        connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID, ...CHILD_PEER_IDS],
        groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID, ...CHILD_PEER_IDS],
        overlayNeighborPeerIds: CHILD_PEER_IDS
    });

async function countHeldEnvelopes(admissionStore: ALInboundAdmissionStore, messages: readonly ALMessage[]): Promise<number> {
    const held = await Promise.all(
        messages.map((message) => admissionStore.readDeliverySurface(toALInboundMessageReference(message), Date.now()))
    );
    return held.filter((delivery) => delivery !== undefined).length;
}

function createTrackMessage(orderingKey: string, seq: number): ALMessage {
    return { ...createInboundTestMessage({ msgId: `${orderingKey}-${seq}` }), ordering: { orderingKey, seq } };
}

function createExclusiveRoomMessage(): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: 'arena.intent', contextId: 'room', resourceId: 'pickup-1' },
            scope: 'room',
            typeId: 'pickup-intent.v1',
            resource: {},
            options: { groupRef: ROOM, ownership: 'exclusive', ttlMs: 60_000 }
        }
    );
}

/** Frozen to the relay's children, so a child's NACK that it is outside the audience is recorded. */
function createRelayedMessage(): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: 'chat', resourceId: 'relayed', contextId: 'room' },
            groupRef: ROOM,
            typeId: 'chat.message.v1',
            resource: { text: 'relayed' },
            options: { reliability: 'at-least-once', ack: 'all-logical-recipients', ttlMs: 60_000 }
        }
    );
    return toALFrozenMulticastMessage(message, {
        recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...CHILD_PEER_IDS],
        snapshotVersion: 1
    });
}

function createChildAcknowledgement(relayed: ALMessage, childPeerId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${childPeerId}`, senderId: childPeerId, ts: Date.now(), traceId: 'trace-child-ack' },
        toTestALAckPayload({
            ackedMsgId: relayed.id.msgId,
            originPeerId: relayed.id.senderId,
            fromPeerId: childPeerId,
            toPeerId: INBOUND_TEST_SELF_PEER_ID,
            observedAtEpochMs: Date.now()
        })
    );
}

function createChildOutsideNack(relayed: ALMessage, childPeerId: string): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${childPeerId}`, senderId: childPeerId, ts: Date.now(), traceId: 'trace-child-nack' },
        toTestALNackPayload({
            msgId: relayed.id.msgId,
            originPeerId: relayed.id.senderId,
            fromPeerId: childPeerId,
            toPeerId: INBOUND_TEST_SELF_PEER_ID,
            reason: 'not-subscribed',
            observedAtEpochMs: Date.now()
        })
    );
}
