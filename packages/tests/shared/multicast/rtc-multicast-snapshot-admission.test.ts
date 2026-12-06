import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import { ROOM_PUBLICATION_CRYPTO, ROOM_PUBLICATION_KEY } from '../signature/publication-crypto-fixtures.ts';
import { NO_RTC_GRANTED_TOPICS } from './rtc-granted-topic-reader-fixtures.ts';
import { signPublication } from './rtc-publication-proof-fixtures.ts';
import { createRoomPublicationVerifier } from './rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './rtc-topic-subscription-reader-fixtures.ts';

const roomRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
/** The manager's own clock reads 1 000 (`createDefaultSnapshotAdmissionManager`). */
const ARRIVING = { nowMs: 1_000, copy: 'arriving' } as const;
const ADMITTED = { nowMs: 1_000, copy: 'admitted' } as const;

describe('RTC multicast snapshot admission at the cache boundary', () => {
    it.each(['multicast', 'broadcast'] as const)('rejects %s before a matching snapshot arrives', (mode) => {
        const manager = createDefaultSnapshotAdmissionManager(new LatestRepository());

        const plan = manager.planIncomingMessage(createRoomMessage(mode), { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);

        expect(plan.dropReason).toBe('not-yet-in-sync: Awaiting a room authority observation');
        expect(plan.dropReasonCode).toBe('not-yet-in-sync');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding.nextHopPeerIds).toEqual([]);
        expect(plan.ack.enabled).toBe(false);
        expect(plan.repair.enabled).toBe(false);
        expect(plan.nack).toMatchObject({ enabled: true, toPeerId: 'peer-1', reason: 'not-yet-in-sync' });
    });

    it('replans the same inbound message after the exact snapshot catches up', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const manager = createDefaultSnapshotAdmissionManager(groupCache);
        const message = await createSignedRoomMessage();
        const stale = createSnapshot();
        groupCache.accept('room-1', { ...stale, group: { ...stale.group, snapshotVersion: 1 } });

        expect((await planVerified(manager, message, { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING)).dropReason).toBe(
            'not-yet-in-sync: Awaiting the required room snapshot version'
        );
        groupCache.accept('room-1', createSnapshot());

        const admitted = await planVerified(manager, message, { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);
        expect(admitted.dropReason).toBeUndefined();
        expect(admitted.localDelivery.enabled).toBe(true);
        expect(admitted.nack.enabled).toBe(false);
    });

    it('uses a current scoped snapshot without an overlay for a signed room multicast', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        groupCache.accept('not-an-overlay-key', createSnapshot());
        const manager = createDefaultSnapshotAdmissionManager(groupCache);
        const message = await createSignedRoomMessage();

        const plan = await planVerified(manager, message, { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);

        expect(plan.dropReason).toBeUndefined();
        expect(plan.localDelivery.enabled).toBe(true);
        const snapshot = createSnapshot();
        groupCache.accept('not-an-overlay-key', {
            ...snapshot,
            activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== 'self'),
            onlineMemberCount: 2
        });
        expect((await planVerified(manager, message, { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING)).localDelivery.enabled).toBe(false);
    });

    it('refuses a room broadcast its room authorizes as unauthorized: every origin freezes one, so none arrives unfrozen', () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        groupCache.accept('room-1', createSnapshot());
        const manager = createDefaultSnapshotAdmissionManager(groupCache);

        const plan = manager.planIncomingMessage(createRoomMessage('broadcast'), { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);

        expect(plan.dropReason).toBe('unauthorized: missing-proof');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding).toMatchObject({ enabled: false, nextHopPeerIds: [] });
        expect(plan.nack.enabled).toBe(false);
    });

    it('does not substitute another workspace snapshot sharing the room id', () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const wrongScope = createSnapshot();
        groupCache.accept('room-1', {
            ...wrongScope,
            group: { ...wrongScope.group, workspaceId: 'workspace-other' }
        });
        const manager = createDefaultSnapshotAdmissionManager(groupCache);

        expect(manager.planIncomingMessage(createRoomMessage('multicast'), { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING).dropReason).toBe(
            'not-yet-in-sync: Awaiting a room authority observation'
        );
    });

    it('does not forward a current room broadcast through an explicitly foreign overlay', () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const current = createSnapshot();
        const foreign: GroupSnapshot = { ...current, group: { ...current.group, workspaceId: 'workspace-other' } };
        groupCache.accept('room-1', current);
        groupCache.accept('foreign-overlay', foreign);
        const overlayCache = new LatestRepository<string, OverlayInfo>();
        overlayCache.accept('foreign-overlay', {
            sourceGroupStateCausalRevision: foreign.causalRevision,
            provenance: 'server',
            state: 'active',
            overlayId: 'foreign-overlay',
            groupRef: foreign.group,
            topology: 'tree',
            name: 'Other workspace',
            createdByClientId: 'owner',
            createdAtEpochMs: 1,
            nextHopSessionIds: ['peer-2'],
            nextHopsBySessionId: undefined,
            degreeLimit: 1,
            overlayVersion: 1,
            updatedAtEpochMs: 1
        });
        const manager = createDefaultSnapshotAdmissionManager(groupCache, overlayCache);
        const message: ALMessage = { ...createRoomMessage('broadcast'), forwarding: { overlayId: 'foreign-overlay' } };

        const plan = manager.planIncomingMessage(message, { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);

        expect(plan.dropReason).toBe('unauthorized');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding).toMatchObject({ enabled: false, nextHopPeerIds: [] });
    });

    it('does not revive an expired cache observation through peek', () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        groupCache.acceptAt({ key: 'room-1', value: createSnapshot(), nowEpochMs: 1, expireAtEpochMs: 2 });
        const manager = createDefaultSnapshotAdmissionManager(groupCache);

        expect(manager.planIncomingMessage(createRoomMessage('multicast'), { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING).dropReason).toBe(
            'not-yet-in-sync: Awaiting a room authority observation'
        );
    });

    it.each([
        { expiresAtEpochMs: 1_001, dropReason: undefined },
        { expiresAtEpochMs: 1_000, dropReason: 'unauthorized' },
        { expiresAtEpochMs: 999, dropReason: 'unauthorized' }
    ])('uses the outbound clock for snapshot expiry at $expiresAtEpochMs', async ({ expiresAtEpochMs, dropReason }) => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const snapshot = createSnapshot();
        groupCache.accept('room-1', { ...snapshot, group: { ...snapshot.group, expiresAtEpochMs } });
        const manager = createDefaultSnapshotAdmissionManager(groupCache);

        const plan = await planVerified(manager, await createSignedRoomMessage(), { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);

        expect(plan.dropReason).toBe(dropReason);
    });

    it.each([
        {
            denial: 'a room the cache holds no observation of',
            toSnapshot: (): GroupSnapshot | undefined => undefined,
            fromPeerId: 'peer-1',
            reason: 'Awaiting a room authority observation'
        },
        {
            denial: 'a required peer the roster carries no session for',
            toSnapshot: () => withoutSession(createSnapshot(), 'peer-1'),
            fromPeerId: 'peer-1',
            reason: 'Awaiting room session authority'
        },
        {
            denial: 'a receiver session whose principal has no member row',
            toSnapshot: () => withoutMember(createSnapshot(), 'self'),
            fromPeerId: 'peer-1',
            reason: 'Awaiting room member authority'
        },
        {
            denial: 'an observation behind the message target floor',
            toSnapshot: () => atSnapshotVersion(createSnapshot(), 1),
            fromPeerId: 'peer-1',
            reason: 'Awaiting the required room snapshot version'
        },
        {
            denial: 'a relayed copy arriving without server relay authority',
            toSnapshot: (): GroupSnapshot | undefined => createSnapshot(),
            fromPeerId: 'peer-2',
            reason: 'Awaiting server room relay authority'
        }
    ])('names $denial in the drop reason the ingress event carries', ({ toSnapshot, fromPeerId, reason }) => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const snapshot = toSnapshot();
        if (snapshot) {
            groupCache.accept('room-1', snapshot);
        }
        const manager = createDefaultSnapshotAdmissionManager(groupCache);

        const plan = manager.planIncomingMessage(createRoomMessage('multicast'), { kind: 'rtc-peer', peerId: fromPeerId }, ARRIVING);

        // The code and the NACK the sender reads stay the contract's; only the detail names the branch.
        expect(plan.dropReason).toBe(`not-yet-in-sync: ${reason}`);
        expect(plan.dropReasonCode).toBe('not-yet-in-sync');
        expect(plan.nack).toMatchObject({ enabled: true, toPeerId: fromPeerId, reason: 'not-yet-in-sync' });
    });

    it('drops a room unicast carrying a proof, which no frame that needs none may carry', () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        groupCache.accept('room-1', createSnapshot());
        const manager = createDefaultSnapshotAdmissionManager(groupCache);
        const proven: ALMessage = {
            ...createRoomUnicast(),
            proof: { alg: 'ES256', keyId: 'k'.repeat(43), signature: 's'.repeat(86) }
        };

        const plan = manager.planIncomingMessage(proven, { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);

        // Unauthorized, so no NACK asks the sender for a resend, and nothing is delivered or forwarded.
        expect(plan.dropReason).toBe('unauthorized: proof-not-required');
        expect(plan.dropReasonCode).toBe('unauthorized');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding).toMatchObject({ enabled: false, nextHopPeerIds: [] });
        expect(plan.nack.enabled).toBe(false);
    });

    it('holds a signed room send not-yet-in-sync while no snapshot of its room is readable to judge its key', async () => {
        const manager = createDefaultSnapshotAdmissionManager(new LatestRepository<string, GroupSnapshot>());

        const plan = await planVerified(manager, await createSignedRoomMessage(), { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);

        expect(plan.dropReason).toBe('not-yet-in-sync: Awaiting a room authority observation');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding).toMatchObject({ enabled: false, nextHopPeerIds: [] });
    });

    it('keeps its room\'s unauthorized refusal of a proof frame frozen at a newer snapshot: it holds nothing for a refresh', () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const snapshot = createSnapshot();
        // The room is closed by the outbound clock (1 000): its admission refuses every frame unauthorized.
        groupCache.accept('room-1', { ...snapshot, group: { ...snapshot.group, expiresAtEpochMs: 999 } });
        const manager = createDefaultSnapshotAdmissionManager(groupCache);
        const message = createRoomMessage('multicast');
        const proven: ALMessage = {
            ...message,
            targets: { mode: 'multicast', groupRef: roomRef, recipientPeerIds: ['peer-1', 'self'], snapshotVersion: 5 },
            proof: { alg: 'ES256', keyId: 'k'.repeat(43), signature: 's'.repeat(86) }
        };

        const plan = manager.planIncomingMessage(proven, { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING);

        expect(plan.dropReason).toBe('unauthorized');
        expect(plan.nack.enabled).toBe(false);
        expect(plan.forwarding).toMatchObject({ enabled: false, nextHopPeerIds: [] });
    });

    it('requires authority for unversioned and originating room plans', () => {
        const manager = createDefaultSnapshotAdmissionManager(new LatestRepository());
        const versioned = createRoomMessage('multicast');
        const unversioned: ALMessage = { ...versioned, targets: { mode: 'multicast', groupRef: roomRef } };

        expect(manager.planIncomingMessage(unversioned, { kind: 'rtc-peer', peerId: 'peer-1' }, ARRIVING).dropReason).toBe(
            'not-yet-in-sync: Awaiting a room authority observation'
        );
        expect(manager.planIncomingMessage(versioned, undefined, ARRIVING).dropReason).toBe(
            'not-yet-in-sync: Awaiting a room authority observation'
        );
    });
});

/**
 * A copy this session admitted before is planned again with the peer it arrived from, so the sender's roster fence and
 * the floors, which are judged only with an arrival peer, still hold; only that peer's own hop is not judged again.
 */
describe('a copy this session admitted before, planned again at the cache boundary', () => {
    const relay = { kind: 'rtc-peer', peerId: 'peer-2' } as const;

    it('fences its sender when a roster beyond its stamp holds no live session of it', () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        groupCache.accept('room-1', withoutSession(atRosterVersion(createSnapshot(), 3), 'peer-1'));
        const manager = createDefaultSnapshotAdmissionManager(groupCache);

        const plan = manager.planIncomingMessage(createRosterStampedRoomMessage(2), relay, ADMITTED);

        expect(plan.dropReasonCode).toBe('membership-fenced');
        expect(plan.localDelivery.enabled).toBe(false);
    });

    it('holds it while the snapshot is behind its floor', () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        groupCache.accept('room-1', atSnapshotVersion(createSnapshot(), 1));
        const manager = createDefaultSnapshotAdmissionManager(groupCache);

        const plan = manager.planIncomingMessage(createRoomMessage('multicast'), relay, ADMITTED);

        expect(plan.dropReason).toBe('not-yet-in-sync: Awaiting the required room snapshot version');
    });

    // An arriving copy over either is not delivered: no server topology admits the relay's edge yet, and a relay with
    // no session is awaited.
    it.each([
        { relayState: 'the receiver holds no server topology yet', toSnapshot: () => createSnapshot() },
        { relayState: 'its relay has left the room', toSnapshot: () => withoutMember(withoutSession(createSnapshot(), 'peer-2'), 'peer-2') }
    ])('delivers it though $relayState', async ({ toSnapshot }) => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        groupCache.accept('room-1', toSnapshot());
        const manager = createDefaultSnapshotAdmissionManager(groupCache);

        const plan = await planVerified(manager, await createSignedRoomMessage(), relay, ADMITTED);

        expect(plan.dropReason).toBeUndefined();
        expect(plan.localDelivery.enabled).toBe(true);
    });
});

function createDefaultSnapshotAdmissionManager(
    groupCache: LatestRepository<string, GroupSnapshot>,
    overlayCache = new LatestRepository<string, OverlayInfo>()
): WebRtcOverlayMulticastManager {
    const manager = new WebRtcOverlayMulticastManager({
        quotaNow: Date.now,
        timers: createDefaultTimers(),
        creationNow: Temporal.Now.instant,
        connectionService: {
            input: { sessionId: 'self' },
            readyPeerIdsForLane: () => ['peer-1', 'peer-2', 'outsider'],
            readPeer: () => undefined
        },
        groupCache,
        overlayCache,
        layoutTransitionsCache: new LatestRepository(),
        plannedOverlayCache: new LatestRepository(),
        replacedLayoutOverlapMs: 15_000,
        multicasterFactory: () => {
            throw new Error('Admission does not construct an outbound multicaster');
        },
        qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
        outboundDiagnostics: undefined,
        outboundSettlements: undefined,
        outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage, nowMs: () => 1_000 }),
        circuitBreaker: toCircuitBreaker(),
        rateLimiter: toRateLimiter(),
        faultPort: createPassThroughTransportFaultPort(),
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        grantedTopics: NO_RTC_GRANTED_TOPICS,
        publicationCrypto: ROOM_PUBLICATION_CRYPTO,
        publicationVerifier: createRoomPublicationVerifier(groupCache),
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
        selfPrincipalId: 'self'
    });
    onTestFinished(() => manager.dispose());
    return manager;
}

function createRoomMessage(mode: 'multicast' | 'broadcast'): ALMessage {
    const route = { topicId: 'chat', contextId: 'room-1', resourceId: 'rtc-message' };
    if (mode === 'multicast') {
        return newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route,
            groupRef: roomRef,
            typeId: 'chat.message',
            resource: { text: 'hello' },
            options: { minSnapshotVersion: 2 }
        });
    }
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route,
        scope: 'room',
        typeId: 'chat.message',
        resource: { text: 'hello' },
        options: {
            groupRef: roomRef,
            minSnapshotVersion: 2
        }
    });
}

/** `peer-1`'s room multicast as its origin sends it: frozen to `self` and `peer-2` at snapshot 2, and signed. */
async function createSignedRoomMessage(): Promise<ALMessage> {
    const message = createRoomMessage('multicast');
    return await signPublication(ROOM_PUBLICATION_CRYPTO, {
        ...message,
        targets: { mode: 'multicast', groupRef: roomRef, minSnapshotVersion: 2, recipientPeerIds: ['self', 'peer-2'], snapshotVersion: 2 }
    });
}

function createRoomUnicast(): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: { topicId: 'chat', contextId: 'room-1', resourceId: 'rtc-message' },
        toPeerId: 'self',
        typeId: 'chat.message',
        resource: { text: 'hello' },
        options: { groupRef: roomRef }
    });
}

/** A frame is planned only after this page's verifier judged its proof, as the inbound runtime awaits it. */
async function planVerified(
    manager: WebRtcOverlayMulticastManager,
    message: ALMessage,
    source: Parameters<WebRtcOverlayMulticastManager['planIncomingMessage']>[1],
    plan: Parameters<WebRtcOverlayMulticastManager['planIncomingMessage']>[2]
) {
    await manager.verifyPublicationProof(message);
    return manager.planIncomingMessage(message, source, plan);
}

/** A room message from `peer-1` stamped with the roster version its origin froze it at. */
function createRosterStampedRoomMessage(rosterVersion: number): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: { topicId: 'chat', contextId: 'room-1', resourceId: 'rtc-message' },
        groupRef: roomRef,
        typeId: 'chat.message',
        resource: { text: 'hello' },
        options: { minSnapshotVersion: 2, rosterVersion }
    });
}

/** The room of `self`, `peer-1` and `peer-2`, each session registering the room key. */
function createSnapshot(): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['self', 'peer-1', 'peer-2'] });
    return {
        ...snapshot,
        group: { ...snapshot.group, snapshotVersion: 2 },
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, publicationKey: ROOM_PUBLICATION_KEY }))
    };
}

function withoutSession(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    return { ...snapshot, activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== sessionId) };
}

function withoutMember(snapshot: GroupSnapshot, principalId: string): GroupSnapshot {
    return { ...snapshot, members: snapshot.members.filter((member) => member.principalId !== principalId) };
}

/** Within one group incarnation every roster change is also a snapshot change. */
function atRosterVersion(snapshot: GroupSnapshot, rosterVersion: number): GroupSnapshot {
    return { ...snapshot, group: { ...snapshot.group, rosterVersion, snapshotVersion: rosterVersion } };
}

function atSnapshotVersion(snapshot: GroupSnapshot, snapshotVersion: number): GroupSnapshot {
    return { ...snapshot, group: { ...snapshot.group, snapshotVersion } };
}
