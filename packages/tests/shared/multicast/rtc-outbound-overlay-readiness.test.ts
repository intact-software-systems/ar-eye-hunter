import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALQosEffectivePolicy, ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage, type ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { WebRtcOverlayMulticastService } from '@shared/multicast/web-rtc-overlay-multicast-service.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import { advanceUntil } from '../advance-until.ts';
import { decodeSentALMessage } from '../al-contracts/wire-form/decode-sent-al-message.ts';
import { commitCompetingOutboundMessageCommit, loseOutboundCommitAttempts } from '../alm/outbound-runtime-test-fixture.ts';
import { installNativeRtcRuntime, type NativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO, ROOM_PUBLICATION_KEY } from '../signature/publication-crypto-fixtures.ts';
import { DeterministicRtcOfferIds } from '../webrtc/deterministic-rtc-offer-ids.ts';
import { NO_RTC_GRANTED_TOPICS } from './rtc-granted-topic-reader-fixtures.ts';
import { CHAIN_PREVIOUS, CHAIN_PROMOTED, toAcceptedLayout, toPromotedLayout } from './rtc-layout-mesh-fixture.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    ORIGIN_ROOM,
    SERVED_REPLACED_LAYOUT_OVERLAP_MS,
    toOriginFrozenTargets,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from './rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './rtc-topic-subscription-reader-fixtures.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';
import { toTestALIdOfSender } from '../to-test-al-id-of-sender.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';

const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const overlayId = toScopedOverlayId(roomRef);
let native: NativeRtcRuntime;

interface OverlayFixture {
    readonly manager: WebRtcOverlayMulticastManager;
    readonly connection: WebRtcConnectionService;
    readonly groups: LatestRepository<string, GroupSnapshot>;
    readonly overlays: LatestRepository<string, OverlayInfo>;
    readonly resources: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>;
    readonly qosProvider: ALQosInputProvider;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    onTestFinished(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    native = installNativeRtcRuntime();
    onTestFinished(() => native.dispose());
});

describe('RTC durable accepted-overlay readiness', () => {
    it('submits prepared accepted traffic through a surviving edge during flowing reconfiguration', async () => {
        const fixture = await createFixture();
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        const message = createMessage('multicast');
        const reconfiguring = createFlowingReconfiguration();
        validateAuthoritativeGroupSnapshot(reconfiguring, roomRef);
        const commit = fixture.resources.admissionStore.commitBundle.bind(fixture.resources.admissionStore);
        vi.spyOn(fixture.resources.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
            const committed = await commit(bundle);
            expect(committed).toBe('committed');
            const prepared = await readPreparedEntry(fixture);
            expect(prepared).toMatchObject({ status: EntityStatus.NEW, dequeueAudit: { attempts: 0 } });
            expect(prepared.audit.expiryTs.epochMilliseconds).toBe(6_000);
            expect(JSON.parse(prepared.resource).payload).toMatchObject({
                kind: 'send-prepared',
                message: { msgId: message.id.msgId, senderId: 'self', expiresAtMs: 6_000 },
                prepared: { forwarding: { nextHopPeerIds: ['peer-1'] } }
            });
            expect(native.createdConnections[0].channels[0].sent).toEqual([]);
            vi.setSystemTime(1_050);
            fixture.groups.accept('room', reconfiguring);
            return committed;
        });

        const admitted = await fixture.manager.enqueueIfAbsent(message);
        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(reconfiguring.causalRevision).toEqual({ groupRevision: 2, presenceRevision: 4 });
        expect(reconfiguring.group.acceptedLayoutIdentity).toEqual({ groupRevision: 1, presenceRevision: 3, version: 7, state: 'active' });
        await vi.advanceTimersByTimeAsync(0);

        const completed = await readPreparedEntry(fixture);
        expect(completed).toMatchObject({ status: EntityStatus.COMPLETED, dequeueAudit: { attempts: 1 } });
        expect(completed.audit.expiryTs.epochMilliseconds).toBe(6_000);
        const sent = native.createdConnections[0].channels[0].sent;
        expect(sent).toHaveLength(1);
        expect(decodeSentALMessage(String(sent[0]))).toMatchObject({
            id: message.id,
            constraints: { expiresAtMs: 6_000 },
            forwarding: { nextHopPeerIds: ['peer-1'] }
        });
        expect(native.createdConnections[1].channels[0].sent).toEqual([]);
    });

    it.each([false, true])(
        'keeps prepared traffic waiting while its recipient is absent from the active sessions and sends it on return (sender absent: %s)',
        async (senderAbsent) => {
            const fixture = await createFixture();
            fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
            const snapshot = createFlowingReconfiguration();
            const sessions = createSnapshot().activeSessions;
            const removed: GroupSnapshot = {
                ...snapshot,
                activeSessions: sessions.filter((session) => session.sessionId !== 'peer-1' && (!senderAbsent || session.sessionId !== 'self')),
                onlineMemberCount: senderAbsent ? 1 : 2
            };
            const restored: GroupSnapshot = {
                ...snapshot,
                causalRevision: { groupRevision: 2, presenceRevision: 5 },
                group: { ...snapshot.group, presenceVersion: 5 },
                activeSessions: sessions,
                onlineMemberCount: 3
            };
            validateAuthoritativeGroupSnapshot(removed, roomRef);
            validateAuthoritativeGroupSnapshot(restored, roomRef);
            const commit = fixture.resources.admissionStore.commitBundle.bind(fixture.resources.admissionStore);
            vi.spyOn(fixture.resources.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
                const committed = await commit(bundle);
                expect(committed).toBe('committed');
                const prepared = await readPreparedEntry(fixture);
                expect(prepared).toMatchObject({ status: EntityStatus.NEW, dequeueAudit: { attempts: 0 } });
                expect(JSON.parse(prepared.resource).payload.prepared.forwarding.nextHopPeerIds).toEqual(['peer-1']);
                fixture.groups.accept('room', removed);
                return committed;
            });

            expect((await fixture.manager.enqueueIfAbsent(createMessage('multicast'))).verdict.kind).toBe('admitted');
            await vi.advanceTimersByTimeAsync(100);
            const afterRemoval = await readPreparedEntry(fixture);
            expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
            fixture.groups.accept('room', restored);
            await vi.advanceTimersByTimeAsync(500);

            expect(afterRemoval).toMatchObject({ status: EntityStatus.RETRY, dequeueAudit: { attempts: 0 } });
            expect(native.createdConnections[0].channels[0].sent).toHaveLength(1);
            expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.COMPLETED, dequeueAudit: { attempts: 1 } });
        }
    );

    it('keeps prepared traffic ready while the room observation is temporarily missing', async () => {
        const fixture = await createFixture();
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        const commit = fixture.resources.admissionStore.commitBundle.bind(fixture.resources.admissionStore);
        vi.spyOn(fixture.resources.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
            const committed = await commit(bundle);
            expect(committed).toBe('committed');
            expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.NEW });
            fixture.groups.delete('room');
            return committed;
        });

        expect((await fixture.manager.enqueueIfAbsent(createMessage('multicast'))).verdict.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(100);
        expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.RETRY, dequeueAudit: { attempts: 0 } });
        expect(native.createdConnections[0].channels[0].sent).toEqual([]);
        fixture.groups.accept('room', createSnapshot());
        await vi.advanceTimersByTimeAsync(100);
        expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.COMPLETED, dequeueAudit: { attempts: 1 } });
        expect(native.createdConnections[0].channels[0].sent).toHaveLength(1);
    });

    it.each(['room-expired', 'session-expired', 'member-removed', 'overlay-removed', 'overlay-foreign'] as const)(
        'never revives prepared traffic revoked by %s during reconfiguration',
        async (revocation) => {
            const fixture = await admitThenRevoke(revocation);
            await vi.advanceTimersByTimeAsync(0);
            expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.COMPLETED, dequeueAudit: { attempts: 1 } });
            fixture.groups.accept('room', createSnapshot());
            fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
            await vi.advanceTimersByTimeAsync(500);
            expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
        }
    );

    it.each(['halted', 'identity-missing', 'identity-removed', 'identity-superseded', 'overlay-superseded'] as const)(
        'keeps prepared traffic waiting through a %s carrier gap during reconfiguration and sends it after restoration',
        async (revocation) => {
            const fixture = await admitThenRevoke(revocation);
            await vi.advanceTimersByTimeAsync(100);
            expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.RETRY, dequeueAudit: { attempts: 0 } });
            expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
            fixture.groups.accept('room', createSnapshot());
            fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
            await vi.advanceTimersByTimeAsync(100);
            expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.COMPLETED, dequeueAudit: { attempts: 1 } });
            expect(native.createdConnections[0].channels[0].sent).toHaveLength(1);
        }
    );

    it('retains prepared traffic while its accepted edge is unavailable and sends after the edge returns', async () => {
        const fixture = await createFixture();
        const overlay = createOverlay(['peer-1']);
        fixture.overlays.accept(overlayId, overlay);
        const message = createMessage('multicast');
        const commit = fixture.resources.admissionStore.commitBundle.bind(fixture.resources.admissionStore);
        vi.spyOn(fixture.resources.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
            const committed = await commit(bundle);
            expect(committed).toBe('committed');
            expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.NEW });
            fixture.overlays.accept(overlayId, { ...overlay, nextHopSessionIds: [] });
            return committed;
        });

        expect((await fixture.manager.enqueueIfAbsent(message)).verdict.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(100);
        expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.RETRY, dequeueAudit: { attempts: 0 } });
        expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);

        fixture.overlays.accept(overlayId, overlay);
        await vi.advanceTimersByTimeAsync(100);
        expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.COMPLETED, dequeueAudit: { attempts: 1 } });
        expect(native.createdConnections[0].channels[0].sent).toHaveLength(1);
    });

    it.each([true, false])('retains captured durability and ACK=%s when provider defaults change during the gap', async (acknowledge) => {
        let defaults: Partial<ALQosEffectivePolicy> = {
            delivery: { algo: 'at-least-once', opts: {} },
            durability: { algo: 'local-outbox', opts: {} },
            ack: { algo: acknowledge ? 'hop' : 'none', opts: { timeoutMs: acknowledge ? 200 : 0 } },
            retry: { algo: 'exp-backoff', opts: { maxAttempts: 2 } }
        };
        const fixture = await createFixture({ defaultsForMessage: () => defaults });
        const message = { ...createMessage('multicast'), delivery: undefined, qos: undefined };
        const warnings = vi.spyOn(console, 'warn');
        const admitted = await fixture.manager.enqueueIfAbsent(message);
        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(admitted.entries).toHaveLength(1);
        expect(admitted.entries[0].status).toBe(EntityStatus.NEW);
        const admittedKeys = await fixture.resources.workQueue.getAllKeys();
        defaults = {
            delivery: { algo: 'best-effort', opts: {} },
            durability: { algo: 'volatile', opts: {} },
            ack: { algo: acknowledge ? 'none' : 'hop', opts: { timeoutMs: acknowledge ? 0 : 300 } },
            retry: { algo: 'none', opts: { maxAttempts: 0 } }
        };
        await vi.advanceTimersByTimeAsync(1_250);
        const pending = await fixture.resources.workQueue.getItem(admitted.entries[0].key);
        expect(pending).toMatchObject({ status: EntityStatus.RESERVED, dequeueAudit: { attempts: 1 } });
        expect(JSON.parse(pending!.resource).constraints.expiresAtMs).toBe(6_000);
        expect(await fixture.resources.workQueue.getAllKeys()).toEqual(admittedKeys);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toBeUndefined();
        expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
        expect(warnings.mock.calls).toEqual([]);

        fixture.overlays.accept(overlayId, createOverlay(['peer-2']));
        await vi.advanceTimersByTimeAsync(100);
        expect(native.createdConnections[0].channels[0].sent).toEqual([]);
        expect(native.createdConnections[1].channels[0].sent).toHaveLength(1);
        if (acknowledge) {
            expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toMatchObject({
                expectedPeerIds: ['peer-2'],
                timeoutMs: 200,
                maxAttempts: 2,
                // The held claim sees the overlay at its 2_300 re-check and releases the row due 1 ms later.
                deadlineAtMs: 2_501
            });
            await fixture.manager.acceptControlMessage(newALAckControlMessage(
                { v: 4, msgId: 'captured-policy-ack', ts: Date.now(), senderId: 'peer-2', traceId: 'trace-rtc-outbound-overlay-readiness' },
                toTestALAckPayload({
                    ackedMsgId: message.id.msgId,
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    originPeerId: 'self',
                    logicalRecipientPeerId: 'peer-2',
                    carrier: 'rtc',
                    status: 'accepted',
                    observedAtEpochMs: Date.now()
                })
            ));
        }
        else {
            expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toBeUndefined();
        }
        await vi.advanceTimersByTimeAsync(500);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toBeUndefined();
        expect(native.createdConnections[1].channels[0].sent).toHaveLength(1);
    });

    it.each(['volatile', 'best-effort', 'nonlocal', 'excluded', 'visited', 'hinted-away'] as const)(
        'does not acquire durable absent-cache work for %s',
        async (denial) => {
            const fixture = await createFixture();
            const original = createMessage('broadcast');
            const message = toIneligibleMessage(original, denial);
            const result = await fixture.manager.enqueueIfAbsent(message);
            expect(result.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
            expect(result.entries).toEqual([]);
            expect(await fixture.resources.workQueue.getAllKeys()).toEqual([]);
        }
    );

    it.each(
        ['unknown', 'pending-session', 'pending-member', 'halted', 'identity-missing', 'identity-stale', 'identity-removed', 'foreign'] as const
    )('holds a durable send admitted in an initial %s carrier gap without sending it', async (gap) => {
        const fixture = await createFixture();
        fixture.groups.delete('room');
        const snapshot = createAuthoritySnapshot(gap);
        if (snapshot) {
            fixture.groups.accept('room', snapshot);
        }
        const result = await fixture.manager.enqueueIfAbsent(createMessage('broadcast'));
        expect(result.verdict.kind, result.reason).toBe('admitted');
        expect(result.entries).toHaveLength(1);
        expect(result.entries[0].status).toBe(EntityStatus.NEW);
        await vi.advanceTimersByTimeAsync(100);
        expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
    });

    it.each(
        ['unknown', 'pending-session', 'pending-member', 'halted', 'identity-missing', 'identity-stale', 'identity-removed', 'foreign'] as const
    )('hands an initial %s carrier gap to the fallback carrier as no-route', async (gap) => {
        const fixture = await createFixture();
        fixture.groups.delete('room');
        const snapshot = createAuthoritySnapshot(gap);
        if (snapshot) {
            fixture.groups.accept('room', snapshot);
        }
        const result = await fixture.manager.enqueueLegIfAbsent(createMessage('broadcast'), 'hand-over');
        expect(result.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(result.entries).toEqual([]);
        expect(await fixture.resources.workQueue.getAllKeys()).toEqual([]);
    });

    it.each(['room-inactive', 'self-only'] as const)('does not hold initial %s authority', async (denial) => {
        const fixture = await createFixture();
        fixture.groups.accept('room', createAuthoritySnapshot(denial)!);
        const result = await fixture.manager.enqueueIfAbsent(createMessage('broadcast'));
        expect(result.verdict.kind, result.reason).toBe(denial === 'room-inactive' ? 'refused' : 'unroutable');
        expect(result.entries).toEqual([]);
        expect(await fixture.resources.workQueue.getAllKeys()).toEqual([]);
    });

    it.each(['removed', 'foreign'] as const)(
        'refuses an explicit %s overlay despite an exact scoped alternative, whatever the leg',
        async (denial) => {
            const fixture = await createFixture();
            fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
            fixture.overlays.accept('explicit', createExplicitOverlay(denial));
            const original = createMessage('broadcast');
            const held = await fixture.manager.enqueueIfAbsent({ ...original, forwarding: { overlayId: 'explicit' } });
            const handedOver = await fixture.manager.enqueueLegIfAbsent(
                { ...original, id: { ...original.id, msgId: 'handed-over' }, forwarding: { overlayId: 'explicit' } },
                'hand-over'
            );
            expect(held.verdict).toMatchObject({ kind: 'refused', reason: 'unauthorized' });
            expect(handedOver.verdict).toMatchObject({ kind: 'refused', reason: 'unauthorized' });
            expect(held.entries).toEqual([]);
            expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
        }
    );

    it.each(['planned', 'wrong-version'] as const)(
        'holds a durable send while its explicit %s overlay is not the exact accepted layout',
        async (gap) => {
            const fixture = await createFixture();
            fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
            fixture.overlays.accept('explicit', createExplicitOverlay(gap));
            const original = createMessage('broadcast');
            const result = await fixture.manager.enqueueIfAbsent({ ...original, forwarding: { overlayId: 'explicit' } });
            expect(result.verdict.kind, result.reason).toBe('admitted');
            await vi.advanceTimersByTimeAsync(100);
            expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
        }
    );

    it('sends a listed room broadcast on exact active topology as the room multicast frozen to its list', async () => {
        const fixture = await createFixture();
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        const original = createMessage('broadcast');
        const listed = original.targets?.mode === 'broadcast'
            ? { ...original, targets: { ...original.targets, recipientPeerIds: ['peer-1'] } }
            : original;
        const result = await fixture.manager.enqueueIfAbsent(listed);
        expect(result.verdict.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(0);
        const sent = native.createdConnections[0].channels[0].sent.map((value) => decodeSentALMessage(String(value)));
        expect(sent.map((message) => message.targets)).toEqual([toOriginFrozenTargets(['peer-1'], 1)]);
    });

    it('holds a durable send while transport authority is halted and sends it after resume', async () => {
        const fixture = await createFixture();
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        fixture.groups.accept('room', createAuthoritySnapshot('halted')!);
        expect((await fixture.manager.enqueueIfAbsent(createMessage('broadcast'))).verdict.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(100);
        expect(native.createdConnections[0].channels[0].sent).toEqual([]);
        fixture.groups.accept('room', createSnapshot());
        await vi.advanceTimersByTimeAsync(100);
        expect(native.createdConnections[0].channels[0].sent).toHaveLength(1);
    });

    it('treats explicit overlay removal as terminal even while the room cache is absent', async () => {
        const fixture = await createFixture();
        const admitted = await fixture.manager.enqueueIfAbsent(createMessage('broadcast'));
        expect(admitted.verdict.kind).toBe('admitted');
        fixture.groups.delete('room');
        fixture.overlays.accept(overlayId, { ...createOverlay(['peer-1']), state: 'removed' });
        await vi.advanceTimersByTimeAsync(100);
        expect(await fixture.resources.workQueue.getItem(admitted.entries[0].key)).toMatchObject({ status: EntityStatus.COMPLETED });
        fixture.groups.accept('room', createSnapshot());
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        await vi.advanceTimersByTimeAsync(100);
        expect(native.createdConnections[0].channels[0].sent).toEqual([]);
    });

    it.each(['unknown', 'pending-session', 'pending-member'] as const)(
        'keeps owned work ready without spending attempts through temporary %s authority',
        async (pending) => {
            const fixture = await createFixture();
            const result = await fixture.manager.enqueueIfAbsent(createMessage('multicast'));
            expect(result.verdict.kind).toBe('admitted');
            fixture.groups.delete('room');
            const snapshot = createAuthoritySnapshot(pending);
            if (snapshot) {
                fixture.groups.accept('room', snapshot);
            }
            await vi.advanceTimersByTimeAsync(1_250);
            expect(await fixture.resources.workQueue.getItem(result.entries[0].key)).toMatchObject({
                status: EntityStatus.RESERVED,
                dequeueAudit: { attempts: 1 }
            });
            fixture.groups.accept('room', createSnapshot());
            fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
            await vi.advanceTimersByTimeAsync(100);
            expect(native.createdConnections[0].channels[0].sent).toHaveLength(1);
        }
    );

    it('reconstructs the same pending canonical work after manager restart', async () => {
        const fixture = await createFixture();
        const message = createMessage('multicast');
        const admitted = await fixture.manager.enqueueIfAbsent(message);
        expect(admitted.verdict.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(200);
        await fixture.manager.dispose();
        const restarted = createManager({
            ...fixture,
            resources: createDefaultALOutboundRuntimeResources({
                decodePrepared: decodeALOutboundTransportMessage,
                stores: { admissionStore: fixture.resources.admissionStore, workQueue: fixture.resources.workQueue }
            })
        });
        expect((await restarted.enqueueIfAbsent(message)).verdict.kind).toBe('duplicate');
        fixture.overlays.accept(overlayId, createOverlay(['peer-2']));
        await vi.advanceTimersByTimeAsync(100);
        expect(native.createdConnections[1].channels[0].sent).toHaveLength(1);
        expect(await fixture.resources.workQueue.getItem(admitted.entries[0].key)).toMatchObject({ status: EntityStatus.COMPLETED });
    });

    it('cancels owned work during the cache gap when its manager is disposed', async () => {
        const fixture = await createFixture();
        expect((await fixture.manager.enqueueIfAbsent(createMessage('broadcast'))).verdict.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(100);
        await fixture.manager.dispose();
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        await vi.advanceTimersByTimeAsync(500);
        expect(native.createdConnections[0].channels[0].sent).toEqual([]);
    });

    it('leaves no native submission after the exact original expiry boundary', async () => {
        const fixture = await createFixture();
        const result = await fixture.manager.enqueueIfAbsent(createMessage('multicast'));
        expect(result.verdict.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(4_999);
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        await vi.advanceTimersByTimeAsync(1);
        expect(native.createdConnections[0].channels[0].sent).toEqual([]);
        await fixture.manager.dispose();
        await vi.advanceTimersByTimeAsync(100);
        expect(native.createdConnections[0].channels[0].sent).toEqual([]);
    });

    it('keeps a zero-copy optimistic admission conflict waiting through a halted carrier gap and admits it on resume', async () => {
        const fixture = await createFixture();
        // Another commit of the message lands before each attempt, and the carrier halts after the first of them.
        loseOutboundCommitAttempts(fixture.resources.admissionStore, async (commit, losing) => {
            await commitCompetingOutboundMessageCommit(commit, losing);
            fixture.groups.accept('room', { ...createSnapshot(), group: { ...createSnapshot().group, transportState: 'halted' } });
        });
        const message = createMessage('multicast');
        let settled = false;
        const enqueued = fixture.manager.enqueueIfAbsent(message).finally(() => {
            settled = true;
        });
        // Admitting the room send signs it with real WebCrypto, which fake time alone does not wait for.
        await advanceUntil(() => settled);
        expect((await enqueued).verdict.kind).toBe('pending');
        expect(await fixture.resources.admissionStore.readSentMessage(message.id.msgId)).toBeUndefined();
        fixture.groups.accept('room', createSnapshot());
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        await advanceUntil(() => native.createdConnections[0].channels[0].sent.length > 0);
        expect(await fixture.resources.admissionStore.readSentMessage(message.id.msgId)).toBeDefined();
        expect(native.createdConnections[0].channels[0].sent).toHaveLength(1);
    });

    it.each(['broadcast', 'multicast'] as const)(
        'retains one %s beyond the retry budget and sends only after exact accepted topology recovers',
        async (mode) => {
            const fixture = await createFixture();
            const message = createMessage(mode);
            const warnings = vi.spyOn(console, 'warn');
            const admitted = await fixture.manager.enqueueIfAbsent(message);
            expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
            expect(admitted.entries).toHaveLength(1);
            expect(admitted.entry ?? admitted.entries[0]).toMatchObject({ status: EntityStatus.NEW });
            await vi.advanceTimersByTimeAsync(0);
            const duplicate = await fixture.manager.enqueueIfAbsent(message);
            expect(duplicate.verdict.kind).toBe('duplicate');
            await vi.advanceTimersByTimeAsync(1_250);
            const canonical = await fixture.resources.workQueue.getItem(admitted.entries[0].key);
            expect(canonical).toMatchObject({ status: EntityStatus.RESERVED, dequeueAudit: { attempts: 1 } });
            expect(JSON.parse(canonical!.resource).constraints.expiresAtMs).toBe(6_000);
            expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
            expect(warnings.mock.calls).toEqual([]);
            expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toBeUndefined();

            fixture.overlays.accept(overlayId, createOverlay(['peer-2']));
            await vi.advanceTimersByTimeAsync(100);

            expect(native.createdConnections[0].channels[0].sent).toEqual([]);
            expect(native.createdConnections[1].channels[0].sent).toHaveLength(1);
            expect(decodeSentALMessage(String(native.createdConnections[1].channels[0].sent[0]))).toMatchObject({
                id: message.id,
                constraints: { expiresAtMs: 6_000 },
                forwarding: { nextHopPeerIds: ['peer-2'] }
            });
            expect(await fixture.resources.workQueue.getItem(admitted.entries[0].key)).toMatchObject({ status: EntityStatus.COMPLETED });
        }
    );

    it('captures ACK policy without a timeout until the recovered recipient set exists', async () => {
        const fixture = await createFixture();
        const original = createMessage('multicast');
        const message = { ...original, qos: { ...original.qos, ack: { algo: 'hop' as const, opts: { timeoutMs: 200 } } } };
        expect((await fixture.manager.enqueueIfAbsent(message)).verdict.kind).toBe('admitted');
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toBeUndefined();
        await vi.advanceTimersByTimeAsync(500);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toBeUndefined();
        fixture.overlays.accept(overlayId, createOverlay(['peer-2']));
        await vi.advanceTimersByTimeAsync(100);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toMatchObject({
            expectedPeerIds: ['peer-2']
        });
        await fixture.manager.acceptControlMessage(newALAckControlMessage(
            { v: 4, msgId: 'recovered-ack', ts: Date.now(), senderId: 'peer-2', traceId: 'trace-rtc-outbound-overlay-readiness' },
            toTestALAckPayload({
                ackedMsgId: message.id.msgId,
                fromPeerId: 'peer-2',
                toPeerId: 'self',
                originPeerId: 'self',
                logicalRecipientPeerId: 'peer-2',
                carrier: 'rtc',
                status: 'accepted',
                observedAtEpochMs: Date.now()
            })
        ));
        await vi.advanceTimersByTimeAsync(500);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'self', msgId: message.id.msgId })).toBeUndefined();
        expect(native.createdConnections[1].channels[0].sent).toHaveLength(1);
    });

    it('retains ordering identity and supersedes older gap work before native recovery', async () => {
        const fixture = await createFixture();
        const original = createMessage('multicast');
        const first: ALMessage = {
            ...original,
            ordering: { orderingKey: 'presence', epoch: 0, seq: 1 },
            qos: { ...original.qos, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'presence' } } }
        };
        const second: ALMessage = { ...first, id: { ...first.id, msgId: 'newer-gap' }, ordering: { orderingKey: 'presence', epoch: 0, seq: 2 } };
        const oldAdmission = await fixture.manager.enqueueIfAbsent(first);
        const newAdmission = await fixture.manager.enqueueIfAbsent(second);
        expect(oldAdmission.verdict.kind, oldAdmission.reason).toBe('admitted');
        expect(newAdmission.verdict.kind, newAdmission.reason).toBe('admitted');
        expect(JSON.parse(newAdmission.entries[0].resource)).toMatchObject({ ordering: second.ordering, constraints: { expiresAtMs: 6_000 } });
        await vi.advanceTimersByTimeAsync(100);
        fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
        await vi.advanceTimersByTimeAsync(100);
        const sent = native.createdConnections[0].channels[0].sent.map((value) => decodeSentALMessage(String(value)));
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ id: second.id, ordering: second.ordering });
        expect(await fixture.resources.workQueue.getItem(oldAdmission.entries[0].key)).toMatchObject({ status: EntityStatus.COMPLETED });
    });

    it.each(['room-inactive', 'session-expired', 'member-removed', 'overlay-removed'] as const)(
        'terminates owned work after %s and never sends it after restoration',
        async (revocation) => {
            const fixture = await createFixture();
            const admitted = await fixture.manager.enqueueIfAbsent(createMessage('broadcast'));
            expect(admitted.verdict.kind).toBe('admitted');
            await vi.advanceTimersByTimeAsync(50);
            const snapshot = createSnapshot();
            const revoked = {
                ...snapshot,
                group: {
                    ...snapshot.group,
                    expiresAtEpochMs: revocation === 'room-inactive' ? Date.now() : null
                },
                activeSessions: snapshot.activeSessions.map((session) => ({
                    ...session,
                    expiresAtEpochMs: revocation === 'session-expired' ? Date.now() : session.expiresAtEpochMs
                })),
                members: snapshot.members.map((member) =>
                    revocation === 'member-removed'
                        ? { ...member, status: 'removed' as const, removed: member.updated, left: null, banned: null }
                        : member
                )
            };
            if (revocation === 'overlay-removed') {
                fixture.overlays.accept(overlayId, { ...createOverlay(['peer-1']), state: 'removed' });
            }
            fixture.groups.accept('room', revoked);
            await vi.advanceTimersByTimeAsync(100);
            expect(await fixture.resources.workQueue.getItem(admitted.entries[0].key)).toMatchObject({ status: EntityStatus.COMPLETED });
            fixture.groups.accept('room', createSnapshot());
            fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
            await vi.advanceTimersByTimeAsync(200);
            expect(native.createdConnections.flatMap((peer) => peer.channels.flatMap((channel) => channel.sent))).toEqual([]);
        }
    );

    it.each(['halted', 'identity-removed'] as const)(
        'keeps owned work through a %s carrier gap and sends it after restoration',
        async (gap) => {
            const fixture = await createFixture();
            const admitted = await fixture.manager.enqueueIfAbsent(createMessage('broadcast'));
            expect(admitted.verdict.kind).toBe('admitted');
            await vi.advanceTimersByTimeAsync(50);
            fixture.overlays.accept(overlayId, createOverlay(['peer-1']));
            fixture.groups.accept('room', createAuthoritySnapshot(gap)!);
            await vi.advanceTimersByTimeAsync(100);
            expect(await fixture.resources.workQueue.getItem(admitted.entries[0].key)).toMatchObject({ status: EntityStatus.RESERVED });
            expect(native.createdConnections[0].channels[0].sent).toEqual([]);
            fixture.groups.accept('room', createSnapshot());
            await vi.advanceTimersByTimeAsync(200);
            expect(native.createdConnections[0].channels[0].sent).toHaveLength(1);
            expect(await fixture.resources.workQueue.getItem(admitted.entries[0].key)).toMatchObject({ status: EntityStatus.COMPLETED });
        }
    );
});

describe.each(['at-least-once', 'best-effort'] as const)(
    'an RTC origin sending a %s frame across a layout promotion',
    (reliability) => {
        it('an origin whose new edge is not open yet sends over its previous edge inside the overlap', async () => {
            const origin = createPromotedOrigin(SERVED_REPLACED_LAYOUT_OVERLAP_MS);
            const frame = createPromotionFrame(reliability);

            const result = await enqueueAndDrain(origin.manager, frame);

            expect(result.verdict).toMatchObject({ kind: 'admitted' });
            expect(origin.channels.b!.sent.filter((copy) => copy.id.msgId === frame.id.msgId)).toHaveLength(1);
            expect(origin.diagnostics.filter((event) => /planner-drop|no-route/.test(JSON.stringify(event)))).toEqual([]);
        });

        it('after the overlap, or with an overlap of zero, an origin with no ready accepted edge keeps the send for the edge\'s opening', async () => {
            const expired = createPromotedOrigin(SERVED_REPLACED_LAYOUT_OVERLAP_MS);
            await vi.advanceTimersByTimeAsync(SERVED_REPLACED_LAYOUT_OVERLAP_MS);
            const unbounded = createPromotedOrigin(0);

            for (const origin of [expired, unbounded]) {
                const result = await enqueueAndDrain(origin.manager, createPromotionFrame(reliability));

                expect(result.verdict).toMatchObject({ kind: 'admitted' });
                origin.ready.peerIds = ['b', 'c'];
                await vi.advanceTimersByTimeAsync(200);
                expect(origin.channels.b!.sent).toEqual([]);
                expect(origin.channels.c!.sent).toHaveLength(1);
            }
        });
    }
);

/**
 * The origin `a` of the chain `a`, `b`, `c`, `d` once the re-planned chain `a`, `c`, `d`, `b` is promoted: its edge to
 * `b` that the promotion drops is still open, and its edge to `c` that the promotion adds is not open yet.
 */
function createPromotedOrigin(replacedLayoutOverlapMs: number): RtcOriginOverlayFixture {
    const snapshot = createOriginSnapshot(['a', 'b', 'c', 'd'], 4);
    const origin = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: CHAIN_PREVIOUS.a!,
        nextHopsBySessionId: CHAIN_PREVIOUS,
        replacedLayoutOverlapMs
    });
    const promoted = toAcceptedLayout(snapshot, toPromotedLayout(CHAIN_PROMOTED), 'a');
    origin.groups.accept('room', promoted.snapshot);
    origin.acceptOverlay(promoted.overlay);
    origin.ready.peerIds = ['b'];
    return origin;
}

function createPromotionFrame(reliability: 'at-least-once' | 'best-effort'): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'position', resourceId: `frame-${reliability}`, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'position.frame.v1',
            resource: { reliability },
            options: { reliability, ack: 'none', ttlMs: 60_000 }
        }
    );
}

function toIneligibleMessage(message: ALMessage, denial: string): ALMessage {
    if (message.targets?.mode !== 'broadcast') {
        throw new Error('Expected a broadcast fixture');
    }
    switch (denial) {
        case 'volatile':
            return { ...message, delivery: { reliability: 'best-effort', ack: 'none' }, qos: { durability: { algo: 'volatile' }, retry: { algo: 'none' } } };
        case 'best-effort':
            return {
                ...message,
                qos: { delivery: { algo: 'best-effort' }, durability: { algo: 'volatile' } },
                delivery: { reliability: 'best-effort', ack: 'none' }
            };
        case 'nonlocal':
            return { ...message, id: toTestALIdOfSender(message.id, 'peer-1') };
        case 'excluded':
            return { ...message, targets: { ...message.targets, exceptPeerIds: ['peer-1', 'peer-2'] } };
        case 'visited':
            return { ...message, diagnostics: { visitedPeerIds: ['peer-1', 'peer-2'] } };
        case 'hinted-away':
            return { ...message, forwarding: { nextHopPeerIds: ['outsider'] } };
        default:
            throw new Error('Unknown message denial fixture');
    }
}

function createAuthoritySnapshot(denial: string): GroupSnapshot | undefined {
    const snapshot = createSnapshot();
    switch (denial) {
        case 'unknown':
            return undefined;
        case 'pending-session':
            return { ...snapshot, activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== 'self') };
        case 'pending-member':
            return { ...snapshot, members: snapshot.members.filter((member) => member.principalId !== 'self') };
        case 'halted':
            return { ...snapshot, group: { ...snapshot.group, transportState: 'halted' } };
        case 'identity-missing':
            return { ...snapshot, group: { ...snapshot.group, acceptedLayoutIdentity: null } };
        case 'identity-stale':
            return { ...snapshot, causalRevision: { groupRevision: 1, presenceRevision: 4 } };
        case 'identity-removed':
            return {
                ...snapshot,
                group: { ...snapshot.group, acceptedLayoutIdentity: { groupRevision: 1, presenceRevision: 3, version: 7, state: 'removed' } }
            };
        case 'room-inactive':
            return { ...snapshot, group: { ...snapshot.group, expiresAtEpochMs: Date.now() } };
        case 'foreign':
            return { ...snapshot, group: { ...snapshot.group, workspaceId: 'other' } };
        case 'self-only':
            return { ...snapshot, activeSessions: snapshot.activeSessions.filter((session) => session.sessionId === 'self') };
        default:
            throw new Error('Unknown authority denial fixture');
    }
}

type ReconfigurationRevocation =
    | 'halted'
    | 'identity-missing'
    | 'identity-removed'
    | 'identity-superseded'
    | 'room-expired'
    | 'session-expired'
    | 'member-removed'
    | 'overlay-removed'
    | 'overlay-foreign'
    | 'overlay-superseded';

/** Admits one multicast over the accepted overlay, then revokes its authority between the commit and the first attempt. */
async function admitThenRevoke(revocation: ReconfigurationRevocation): Promise<OverlayFixture> {
    const fixture = await createFixture();
    const overlay = createOverlay(['peer-1']);
    fixture.overlays.accept(overlayId, overlay);
    const revoked = createRevokedReconfiguration(revocation);
    const commit = fixture.resources.admissionStore.commitBundle.bind(
        fixture.resources.admissionStore
    );
    vi.spyOn(fixture.resources.admissionStore, 'commitBundle').mockImplementationOnce(
        async (bundle) => {
            const committed = await commit(bundle);
            expect(committed).toBe('committed');
            expect(await readPreparedEntry(fixture)).toMatchObject({ status: EntityStatus.NEW });
            fixture.groups.accept('room', revoked);
            fixture.overlays.accept(overlayId, {
                ...overlay,
                state: revocation === 'overlay-removed' ? 'removed' : 'active',
                groupRef: revocation === 'overlay-foreign'
                    ? { ...roomRef, workspaceId: 'other' }
                    : roomRef,
                overlayVersion: revocation === 'overlay-superseded' ? 8 : 7,
                nextHopSessionIds: ['peer-1']
            });
            return committed;
        }
    );
    expect((await fixture.manager.enqueueIfAbsent(createMessage('multicast'))).verdict.kind).toBe(
        'admitted'
    );
    return fixture;
}

function createRevokedReconfiguration(revocation: ReconfigurationRevocation): GroupSnapshot {
    const snapshot = createFlowingReconfiguration();
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            transportState: revocation === 'halted' ? 'halted' : 'flowing',
            expiresAtEpochMs: revocation === 'room-expired' ? 1_000 : null,
            acceptedLayoutIdentity: revocation === 'identity-missing'
                ? null
                : revocation === 'identity-removed'
                ? { groupRevision: 2, presenceRevision: 4, version: 8, state: 'removed' }
                : revocation === 'identity-superseded'
                ? { groupRevision: 2, presenceRevision: 4, version: 8, state: 'active' }
                : snapshot.group.acceptedLayoutIdentity
        },
        activeSessions: snapshot.activeSessions.map((session) =>
            revocation === 'session-expired' && session.sessionId === 'peer-1'
                ? { ...session, expiresAtEpochMs: 1_000 }
                : session
        ),
        members: snapshot.members.map((member) =>
            revocation === 'member-removed' && member.principalId === 'peer-1'
                ? {
                    ...member,
                    status: 'removed',
                    removed: member.updated,
                    left: null,
                    banned: null
                }
                : member
        )
    };
}

function createExplicitOverlay(kind: 'removed' | 'foreign' | 'planned' | 'wrong-version'): OverlayInfo {
    return {
        ...createOverlay(['peer-2']),
        overlayId: 'explicit',
        state: kind === 'removed' ? 'removed' : 'active',
        groupRef: kind === 'foreign' ? { ...roomRef, workspaceId: 'other' } : roomRef,
        provenance: kind === 'planned' ? 'bootstrap' : 'server',
        overlayVersion: kind === 'wrong-version' ? 8 : 7
    };
}

async function createFixture(qosProvider?: ALQosInputProvider): Promise<OverlayFixture> {
    const connection = new WebRtcConnectionService({ send: async () => {}, connect: async () => {} }, {
        sessionId: 'self',
        token: 'test-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
        dataChannelName: 'alm',
        rtcSignalingTopicId: 'rtc'
    }, {
        faultPort: createPassThroughTransportFaultPort(),
        createOfferId: new DeterministicRtcOfferIds().createOfferId,
        nowEpochMs: () => Date.now(),
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: () => Date.now(),
        firstConnectionGeneration: Date.now(),
        peerAdmission: UNGATED_TEST_PEER_ADMISSION
    });
    onTestFinished(() => {
        for (const peerId of connection.knownPeerIds()) {
            connection.removePeerIfPresent(peerId);
        }
    });
    for (const peerId of ['peer-1', 'peer-2']) {
        connection.ensurePeerConnectionStarted(peerId, true);
    }
    for (const peer of native.createdConnections) {
        peer.setConnected();
        await peer.channels[0].open();
    }
    const groups = new LatestRepository<string, GroupSnapshot>();
    onTestFinished(() => groups.dispose());
    const overlays = new LatestRepository<string, OverlayInfo>();
    onTestFinished(() => overlays.dispose());
    groups.accept('room', createSnapshot());
    const resources = createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage, random: () => 0.5 });
    const carrierQosProvider = toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, qosProvider);
    const manager = createManager({ connection, groups, overlays, resources, qosProvider: carrierQosProvider });
    return { manager, connection, groups, overlays, resources, qosProvider: carrierQosProvider };
}

function createManager(fixture: Omit<OverlayFixture, 'manager'>): WebRtcOverlayMulticastManager {
    const manager = new WebRtcOverlayMulticastManager({
        quotaNow: Date.now,
        timers: createDefaultTimers(),
        creationNow: Temporal.Now.instant,
        connectionService: fixture.connection,
        groupCache: fixture.groups,
        overlayCache: fixture.overlays,
        layoutTransitionsCache: new LatestRepository(),
        plannedOverlayCache: new LatestRepository(),
        replacedLayoutOverlapMs: 15_000,
        multicasterFactory: (id) => new WebRtcOverlayMulticastService(id, fixture.connection),
        qosProvider: fixture.qosProvider,
        outboundDiagnostics: undefined,
        outboundSettlements: undefined,
        outboundRuntime: fixture.resources,
        circuitBreaker: toCircuitBreaker(),
        rateLimiter: toRateLimiter(),
        faultPort: createPassThroughTransportFaultPort(),
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        grantedTopics: NO_RTC_GRANTED_TOPICS,
        publicationCrypto: ROOM_PUBLICATION_CRYPTO,
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
        selfPrincipalId: fixture.connection.input.sessionId
    });
    onTestFinished(() => manager.dispose());
    return manager;
}

/** The room of `self`, `peer-1` and `peer-2`, each session registering the room key the origin signs its room sends with. */
function createSnapshot(): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['self', 'peer-1', 'peer-2'] });
    return {
        ...snapshot,
        group: { ...snapshot.group, acceptedLayoutIdentity: { groupRevision: 1, presenceRevision: 3, version: 7, state: 'active' } },
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, publicationKey: ROOM_PUBLICATION_KEY }))
    };
}

function createFlowingReconfiguration(): GroupSnapshot {
    const snapshot = createSnapshot();
    return {
        ...snapshot,
        causalRevision: { groupRevision: 2, presenceRevision: 4 },
        group: {
            ...snapshot.group,
            snapshotVersion: 2,
            presenceVersion: 4,
            lifecycleState: 'reconfiguring',
            formationEpoch: 1,
            formationElectorate: ['self', 'peer-1', 'peer-2']
        },
        activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== 'peer-2'),
        onlineMemberCount: 2
    };
}

async function readPreparedEntry(fixture: OverlayFixture): Promise<ResourceEntry> {
    const rows = await Promise.all((await fixture.resources.workQueue.getAllKeys()).map((key) => fixture.resources.workQueue.getItem(key)));
    const prepared = rows.filter((row) => row && JSON.parse(row.resource).payload?.kind === 'send-prepared');
    expect(prepared).toHaveLength(1);
    return prepared[0]!;
}

function createOverlay(nextHopSessionIds: readonly string[]): OverlayInfo {
    return {
        overlayId,
        groupRef: roomRef,
        provenance: 'server',
        state: 'active',
        topology: 'tree',
        name: 'room',
        sourceGroupStateCausalRevision: { groupRevision: 1, presenceRevision: 3 },
        nextHopSessionIds,
        nextHopsBySessionId: undefined,
        degreeLimit: 3,
        overlayVersion: 7,
        createdByClientId: 'self',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1
    };
}

function createMessage(mode: 'broadcast' | 'multicast'): ALMessage {
    const route = { topicId: 'chat', resourceId: 'gap', contextId: 'room' };
    const options = {
        ttlMs: 5_000,
        reliability: 'at-least-once' as const,
        qos: { durability: { algo: 'local-outbox' as const }, retry: { algo: 'exp-backoff' as const, opts: { maxAttempts: 2 } } }
    };
    return mode === 'broadcast'
        ? newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route,
            scope: 'room',
            typeId: 'chat.message',
            resource: { text: 'gap' },
            options: { ...options, groupRef: roomRef }
        })
        : newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route,
            groupRef: roomRef,
            typeId: 'chat.message',
            resource: { text: 'gap' },
            options
        });
}
