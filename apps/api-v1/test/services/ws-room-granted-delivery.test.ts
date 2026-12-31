import { afterEach, setSystemTime, spyOn, test } from 'bun:test';
import assert from 'node:assert/strict';

import { toAccountSessionLogout } from '@shared-server/rallar-system/auth/mutation/compute/compute-auth-account-access.ts';
import { toAuthLogoutOutbox } from '@shared-server/rallar-system/auth/mutation/compute/to-auth-logout-outbox.ts';
import { toAuthLogoutProvenanceFacts } from '@shared-server/rallar-system/auth/mutation/compute/to-auth-logout-provenance-facts.ts';
import type { PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import type { GroupPublicationAuthority } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { installLiveWsNoticeSubscriber } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice-subscriber.ts';
import { encodeLiveWsNotice } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import {
    createQueueBoxPubSubOutboxPublisher,
    installQueueBoxPubSubBridge,
    type QueueBoxPubSubOutboxPublisher
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import { createServerPublishRoomAudienceReader } from '@shared-server/rallar-system/websocket/read-server-publish-room-audience.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import { newALBroadcastMessage, newALEventRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID, AL_CONTROL_RECEIPT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALNackPayload, decodeALReceiptPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { newALAckControlMessage, type ALReceiptPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundPendingAckRef } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createInMemoryALReceiptRecordStores, type ALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupTopicSubscription } from '@shared/api/group-publication/group-topic-subscriptions.ts';
import type { GroupMember, GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarServerWsFanout } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsCapturedRecipientEligibilityFilters } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { WsQueueBoxServerTargetResolution } from '@shared/services/ws-queue-box-server/ws-queue-box-server-target-resolution.ts';
import { ConnectionContext, DROPPED_FRAME, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { createTestGroup } from '../../../../packages/tests/create-test-group.ts';
import { signPublication } from '../../../../packages/tests/shared/multicast/rtc-publication-proof-fixtures.ts';
import {
    createAvailablePublicationCryptoFixture,
    ROOM_PUBLICATION_CRYPTO,
    ROOM_PUBLICATION_KEY
} from '../../../../packages/tests/shared/signature/publication-crypto-fixtures.ts';
import { attachTestWebSocket } from '../../../../packages/tests/shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../packages/tests/shared/websocket/test-web-socket.ts';
import { API_V1_LIVE_WS_NOTICE_CHANNEL, createApiV1LiveWsNoticeTransport } from '../../src/db/api-v1-live-ws-notice-transport.ts';
import { createLocalQueuePubSubBridge, createLocalQueuePubSubBus, type LocalQueuePubSubBus } from '../../src/db/local-queue-pubsub-bridge.ts';
import { filterDurablyLiveWsSessionIds } from '../../src/services/filter-durably-live-ws-session-ids.ts';
import { filterGrantedWsRecipientSessionIds } from '../../src/services/filter-granted-ws-recipient-session-ids.ts';
import { filterKeptCopyWsSessionIds } from '../../src/services/filter-kept-copy-ws-session-ids.ts';
import { filterRoomAudienceWsSessionIds } from '../../src/services/filter-room-audience-ws-session-ids.ts';
import { createApiV1RoomWsAuthorizer } from '../../src/services/ws-topic-room-authorizer.ts';
import { waitUntil } from '../wait-for.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const FEED = 'room.feed';
const SERVER_PEER_ID = 'room-granted-delivery';
const PRODUCER = 'feed-producer';
const MEMBERS_TOPIC = 'room.chat';

type Grants = Readonly<Record<string, GroupPublicationTopicPermissions | undefined>>;
/** Session id → the generation its live subscription to the feed asserts; its live client row carries the same. */
type Subscriptions = Readonly<Record<string, string>>;
/** One read of the room: the probed snapshot with the feed's fresh subscription rows, or no current snapshot. */
type RoomRead = () => Promise<GroupPublicationAuthority | undefined>;

/** Alice publishes, Bob and Carol subscribe. */
const GRANTS: Grants = {
    alice: { publish: true, subscribe: false },
    bob: { publish: false, subscribe: true },
    carol: { publish: false, subscribe: true }
};
const REVOKED_CAROL: Grants = { ...GRANTS, carol: undefined };
/** Every session subscribes to the feed under its first generation. */
const SUBSCRIBED: Subscriptions = { alice: 'client-generation-alice', bob: 'client-generation-bob', carol: 'client-generation-carol' };
const UNSUBSCRIBED_CAROL: Subscriptions = { alice: SUBSCRIBED.alice, bob: SUBSCRIBED.bob };
const ROOM_PRINCIPAL_IDS = ['alice', 'bob', 'carol'] as const;
/** One past the 256 entries a wire collection holds. */
const OVER_WIRE_LIMIT_SUBSCRIBER_IDS = Array.from({ length: 257 }, (_, index) => `subscriber-${String(index + 1).padStart(3, '0')}`);
const OVER_WIRE_LIMIT_DELIVERIES = [
    ['none', { reliability: 'best-effort', ack: 'none' }],
    ['receiver', { reliability: 'at-least-once', ack: 'receiver' }]
] as const;

/** The room's authority reads. Each takes the next queued answer, the last one repeating; the room of `GRANTS` when none is queued. */
interface RoomAuthorityReads {
    readonly reads: RoomRead[];
    readonly recheck: RecheckRead;
    readonly readCount: () => number;
    readonly readRoom: (ref: GroupRef) => Promise<GroupPublicationAuthority | undefined>;
    /** The D498 re-check's read: `recheck.read` when set, else the next turn of `reads`. */
    readonly readRecheckRoom: (ref: GroupRef) => Promise<GroupPublicationAuthority | undefined>;
}

interface RecheckRead {
    /** When set, the D498 re-check reads this instead of taking its turn in `reads`. */
    read: RoomRead | undefined;
}

interface GrantedDeliveryHarness {
    /** Claims this instance's work. */
    readonly engine: InboxOutboxEngine;
    readonly service: WsQueueBoxServerService;
    readonly router: RallarServerWsRouter;
    readonly server: JsonWebSocketServer;
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    /** The test's own reader of the receipt record the server counts its own publications in. */
    readonly record: ALReceiptRecord;
    readonly reads: RoomRead[];
    readonly recheck: RecheckRead;
    readonly readCount: () => number;
    readonly cell: GrantedDeliveryCell;
}

/** What the instances of one database share. */
interface GrantedDeliveryCell {
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly receiptRecordStores: ALReceiptRecordStores;
    readonly roomReads: RoomAuthorityReads;
    readonly bus: LocalQueuePubSubBus;
}

interface GrantedDeliveryHarnessInput {
    /** The fanout of the granted feed and of the members topic `room.chat` the harness also defines. */
    readonly fanout: RallarServerWsFanout;
    /** Installs a cluster bridge, over a pub/sub this instance shares with those that share its `cell`. */
    readonly cluster?: boolean;
    /** Another harness's, for a second instance over one database; its own when absent. */
    readonly cell?: GrantedDeliveryCell;
    /** Wires the server, and the bridge when installed, without the D498 re-check port: the half-wired composition. */
    readonly withoutRecheck?: boolean;
}

/** What the check of Carol's kept copy reads. */
interface KeptCopyRead {
    readonly fact: string;
    readonly topicId: string;
    readonly read: RoomRead;
}

/** What the next attempt reads after Carol's first copy failed to send, and how many copies she gets. */
interface FailedSendCheck extends KeptCopyRead {
    readonly delivered: 0 | 1;
}

/** What differs for the publisher Alice from the room of `GRANTS`. */
interface PublisherReadInput {
    readonly mayPublish?: boolean;
    /** False once the room holds no session of hers. */
    readonly present?: boolean;
}

/** What differs for Carol, or for the whole room, from the room of `GRANTS`. */
interface CarolReadInput {
    readonly member?: Pick<GroupMember, 'status'>;
    readonly group?: Pick<GroupSnapshot['group'], 'status'>;
    /** False once the room holds no session of hers. */
    readonly present?: boolean;
}

// The server-producer retry tests hold the wall clock.
afterEach(() => {
    setSystemTime();
});

test('WS verifies the signed publication and delivers a server copy with the original deadline', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        const authority = createAuthority(GRANTS);
        harness.reads.push(async () => ({
            ...authority,
            snapshot: {
                ...authority.snapshot,
                activeSessions: authority.snapshot.activeSessions.map((session) =>
                    session.sessionId === 'alice' ? { ...session, publicationKey: ROOM_PUBLICATION_KEY } : session
                )
            }
        }));
        const other = await createAvailablePublicationCryptoFixture();
        const unregistered = await signPublication(other, feedMessage({ senderId: 'alice', msgId: 'different-key' }));
        await harness.service.acceptIncomingMessage(unregistered, 'alice');
        assert.deepEqual(readNackReasons(frames.alice, unregistered), ['unauthorized']);
        const signed = await signPublication(ROOM_PUBLICATION_CRYPTO, feedMessage({ senderId: 'alice', msgId: 'signed-fallback' }));
        assert.equal((await harness.service.acceptIncomingMessage(signed, 'alice')).right?.kind, 'admitted');
        await waitFor(() => readDelivered(frames.bob, signed) === 1);
        const copy = frames.bob.map(decodePersistedALMessage).find((frame) => frame.id.msgId === signed.id.msgId);
        assert.ok(copy);
        assert.deepEqual(copy.id, signed.id);
        assert.equal(copy.constraints?.expiresAtMs, signed.constraints?.expiresAtMs);
        assert.equal(copy.proof, undefined);
        assert.equal(readDelivered(frames.bob, unregistered), 0);
        const expired = await signPublication(ROOM_PUBLICATION_CRYPTO, {
            ...feedMessage({ senderId: 'alice', msgId: 'expired-fallback' }),
            constraints: { expiresAtMs: Date.now() }
        });
        await harness.service.acceptIncomingMessage(expired, 'alice');
        assert.deepEqual(readNackReasons(frames.alice, expired), ['expired']);
        assert.equal(readDelivered(frames.bob, expired), 0);
    });
});

test('each of socket admission, pending replay, inbox dispatch and route refuses a publication without a grant', async () => {
    for (const pass of ['socket admission', 'pending replay', 'inbox dispatch', 'route'] as const) {
        await withHarness({ fanout: 'live-only' }, async (harness) => {
            const aliceFrames = addConnection(harness.server, 'alice');
            const bobFrames = addConnection(harness.server, 'bob');
            const revoked = createAuthority({ ...GRANTS, alice: undefined }, { snapshotVersion: pass === 'pending replay' ? 4 : 3 });
            // The read that sees the revoke: admission is read 1, inbox dispatch read 2, route read 3.
            const grantedReads = { 'socket admission': 0, 'pending replay': 1, 'inbox dispatch': 1, route: 2 }[pass];
            harness.reads.push(
                ...Array.from({ length: grantedReads }, () => () => Promise.resolve(createAuthority(GRANTS))),
                () => Promise.resolve(revoked)
            );
            const message = feedMessage({
                senderId: 'alice',
                msgId: `refused-at-${pass.replaceAll(' ', '-')}`,
                ...(pass === 'pending replay' ? { minSnapshotVersion: 4 } : {})
            });

            await harness.service.acceptIncomingMessage(message, 'alice');
            await waitFor(() => harness.readCount() > grantedReads);
            await settle();

            assert.equal(readDelivered(bobFrames, message), 0, pass);
            // The refusing pass is the last to read: a pass after it never runs.
            assert.equal(harness.readCount(), grantedReads + 1, pass);
            // Socket admission, a pending replay and route answer with the NACK; inbox dispatch drops the message.
            assert.deepEqual(
                readNackReasons(aliceFrames, message).filter((reason) => reason === 'no-publish-grant'),
                pass === 'inbox dispatch' ? [] : ['no-publish-grant'],
                pass
            );
        });
    }
});

for (const step of ['single-instance dequeue', 'cluster send'] as const) {
    test(`a revoke between enqueue and dequeue skips the revoked session at ${step}`, async () => {
        await withHarness({ fanout: 'outbox', cluster: step === 'cluster send' }, async (harness) => {
            const frames = addAudience(harness.server);
            // Admission, inbox dispatch and route read the grant; the revoke commits before the dequeue's re-check.
            harness.reads.push(...grantedReads(3), revokedReads());
            const message = feedMessage({ senderId: 'alice', msgId: `dequeue-${step.replaceAll(' ', '-')}` });

            assert.deepEqual((await harness.service.acceptIncomingMessage(message, 'alice')).right, { kind: 'admitted' });
            await waitFor(() => readDelivered(frames.bob, message) > 0);
            await settle();

            assert.equal(readDelivered(frames.bob, message), 1);
            assert.equal(readDelivered(frames.carol, message), 0);
            assert.equal(readDelivered(frames.alice, message), 0);
        });
    });
}

test('a revoke between enqueue and dequeue skips the revoked session at repair', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        // The first dequeue sends to both subscribers; neither acknowledges, and the revoke commits before the retry.
        harness.reads.push(...grantedReads(4), revokedReads());
        const message = {
            ...feedMessage({ senderId: 'alice', msgId: 'repaired-revoke' }),
            qos: { ack: { algo: 'receiver', opts: { timeoutMs: 50 } } }
        } as const;

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) >= 2);
        await settle();

        assert.equal(readDelivered(frames.bob, message) >= 2, true);
        assert.equal(readDelivered(frames.carol, message), 1);
    });
});

test('a revoke between enqueue and dequeue records the revoked session outside the audience, expected set unchanged', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        harness.reads.push(...grantedReads(3), revokedReads());
        const message = feedMessage({ senderId: 'alice', msgId: 'receipted-revoke' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) > 0);
        await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
        await waitFor(() => readReceipts(frames.alice).some((receipt) => receipt.phase === 'complete'));

        assertOutsideAudienceReceipt(readReceipts(frames.alice), { confirmed: ['bob'], outside: ['carol'] });
        assert.equal(readDelivered(frames.carol, message), 0);
    });
});

test('a revoke between enqueue and dequeue skips the revoked session at the awaited hold', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const aliceFrames = addConnection(harness.server, 'alice');
        // Bob and Carol upgraded but have not opened their sockets: the dequeued row waits for them.
        for (const sessionId of ['bob', 'carol']) {
            harness.server.expectedConnections.expect({ id: sessionId, generationId: 'generation', expiresAtEpochMs: Date.now() + 60_000 });
        }
        // Admission, dispatch, route and the dequeue read the grant; Carol's held send re-checks after the revoke.
        harness.reads.push(...grantedReads(4), revokedReads());
        const message = feedMessage({ senderId: 'alice', msgId: 'held-revoke' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => harness.readCount() >= 4);
        await settle();
        const bob = openLateConnection(harness.server, 'bob');
        const carol = openLateConnection(harness.server, 'carol');
        await waitFor(() => readDelivered(bob, message) > 0);
        await settle();

        assert.equal(readDelivered(bob, message), 1);
        assert.equal(readDelivered(carol, message), 0);
        assert.equal(readDelivered(aliceFrames, message), 0);
    });
});

test('two held granted rows for one session reach it in admission order however long their re-checks take', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        addConnection(harness.server, 'alice');
        harness.server.expectedConnections.expect({ id: 'bob', generationId: 'generation', expiresAtEpochMs: Date.now() + 60_000 });
        let rechecks = 0;
        // Each row's dequeue re-checks once; the first held re-check then answers after the second.
        harness.recheck.read = async () => {
            rechecks += 1;
            if (rechecks === 3) {
                await new Promise((resolve) => setTimeout(resolve, 40));
            }
            return createAuthority(GRANTS);
        };
        const first = feedMessage({ senderId: 'alice', msgId: 'held-first' });
        const second = feedMessage({ senderId: 'alice', msgId: 'held-second' });

        await harness.service.acceptIncomingMessage(first, 'alice');
        await harness.service.acceptIncomingMessage(second, 'alice');
        await waitFor(() => rechecks >= 2);
        await settle();
        const bob = openLateConnection(harness.server, 'bob');
        await waitFor(() => readDelivered(bob, first) > 0 && readDelivered(bob, second) > 0);

        const order = bob.map((frame) => decodePersistedALMessage(frame).id.msgId).filter((msgId) => msgId.startsWith('held-'));
        assert.deepEqual(order, ['held-first', 'held-second']);
    });
});

test('a server-producer outbox row skips a subscriber revoked before dequeue, never expects it in its own receipt, and completes on the others', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        // The publish reads the grant once; the revoke commits before the dequeue.
        harness.reads.push(...grantedReads(1), revokedReads());
        const message = feedMessage({ senderId: SERVER_PEER_ID, msgId: 'produced-revoke' });
        const receipt = { originPeerId: SERVER_PEER_ID, msgId: 'produced-revoke' };

        const result = await harness.router.publish({ message, fanout: 'outbox', producerId: PRODUCER });
        await waitFor(() => readDelivered(frames.bob, message) > 0);
        await settle();

        assert.equal(result.status, 'queued-outbox');
        assert.equal(readDelivered(frames.bob, message), 1);
        assert.equal(readDelivered(frames.carol, message), 0);
        const pending = await harness.stores.admissionStore.readReceiptState(receipt);
        assert.deepEqual(pending?.expectedPeerIds, ['bob']);
        assert.deepEqual(pending?.outsideAudiencePeerIds, []);

        await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
        await waitFor(async () => await harness.stores.admissionStore.readPendingAck(receipt) === undefined);

        assert.equal(await harness.stores.admissionStore.readPendingAck(receipt), undefined);
    });
});

test('a server-producer outbox row skips a subscriber revoked before its retry, records it outside its own receipt, and completes on the others', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        // The publish and the first dequeue read the grant; neither subscriber acknowledges, and the revoke commits
        // before the retry.
        harness.reads.push(...grantedReads(2), revokedReads());
        const message = {
            ...feedMessage({ senderId: SERVER_PEER_ID, msgId: 'produced-retry-revoke' }),
            qos: { ack: { algo: 'receiver', opts: { timeoutMs: 50 } } }
        } as const;
        const receipt = { originPeerId: SERVER_PEER_ID, msgId: 'produced-retry-revoke' };

        setSystemTime(Date.now());
        await harness.router.publish({ message, fanout: 'outbox', producerId: PRODUCER });
        await waitFor(() => readDelivered(frames.bob, message) > 0 && readDelivered(frames.carol, message) > 0);
        await moveClockToReceiptRetry(harness, receipt);
        // The record holds the retry's drop; the server's row learns it from the terminal receipt.
        await waitFor(async () => (await harness.record.read(receipt)).right?.tally.outsideAudienceRecipientPeerIds.includes('carol') === true);
        await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
        await waitFor(async () => await harness.stores.admissionStore.readPendingAck(receipt) === undefined);
        await settle();

        assert.equal(readDelivered(frames.carol, message), 1);
        const row = await harness.stores.admissionStore.readReceiptState(receipt);
        assert.deepEqual(row?.expectedPeerIds, ['bob', 'carol']);
        assert.deepEqual(row?.outsideAudiencePeerIds, ['carol']);
        assert.equal(await harness.stores.admissionStore.readPendingAck(receipt), undefined);
        // A head that timed out also settles the row: only its phase shows bob's ACK completed the receipt.
        const head = (await harness.record.read(receipt)).right?.head;
        assert.equal(head?.phase, 'complete');
        if (head?.phase !== 'complete') {
            throw new Error('the receipt head is not complete');
        }
        assert.deepEqual(head.confirmedRecipientPeerIds, ['bob']);
        assert.deepEqual(head.outsideAudienceRecipientPeerIds, ['carol']);
    });
});

test('a failed snapshot read at dequeue sends nothing and keeps the row for retry', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        harness.reads.push(...grantedReads(3), () => Promise.reject(new Error('version probe failed')));
        const message = feedMessage({ senderId: 'alice', msgId: 'probe-failed' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => harness.readCount() >= 5);
        await settle();

        assert.equal(readDelivered(frames.bob, message), 0);
        assert.equal(readDelivered(frames.carol, message), 0);
        const rows = await readRelayRows(harness, message);
        assert.equal(rows.length, 1);
        assert.notEqual(rows[0]?.status, EntityStatus.COMPLETED);
    });
});

for (const cluster of [false, true]) {
    test(`a granted outbox row with no re-check port reaches nobody (${cluster ? 'cluster send' : 'single instance'})`, async () => {
        await withHarness({ fanout: 'outbox', cluster, withoutRecheck: true }, async (harness) => {
            const frames = addAudience(harness.server);
            const message = feedMessage({ senderId: 'alice', msgId: `unchecked-${cluster ? 'cluster' : 'single'}` });

            assert.deepEqual((await harness.service.acceptIncomingMessage(message, 'alice')).right, { kind: 'admitted' });
            await waitFor(async () => (await readRelayRows(harness, message))[0]?.status === EntityStatus.COMPLETED);
            await settle();

            assert.equal(readDelivered(frames.bob, message), 0);
            assert.equal(readDelivered(frames.carol, message), 0);
        });
    });
}

test('a run of granted rows for a missing room does not stop a members row\'s delivery and does not open the dequeue breaker', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        const granted = Array.from({ length: 12 }, (_, index) => feedMessage({ senderId: 'alice', msgId: `missing-room-${index}` }));
        // Admission, dispatch and route read the room; every dequeue re-check then finds it gone.
        harness.recheck.read = () => Promise.resolve(undefined);
        for (const message of granted) {
            await harness.service.acceptIncomingMessage(message, 'alice');
        }
        await waitFor(async () =>
            (await Promise.all(granted.map((message) => readRelayRows(harness, message))))
                .every((rows) => rows[0]?.status === EntityStatus.COMPLETED)
        );
        // The room is back for the members row, whose dequeue reads the room's live generations.
        harness.recheck.read = undefined;
        const members = feedMessage({ senderId: 'alice', msgId: 'members-after-missing-room', topicId: MEMBERS_TOPIC });

        await harness.service.acceptIncomingMessage(members, 'alice');
        await waitFor(() => readDelivered(frames.bob, members) > 0);

        assert.equal(readDelivered(frames.bob, members), 1);
        assert.equal(readDelivered(frames.carol, members), 1);
        assert.equal(granted.some((message) => readDelivered(frames.bob, message) > 0), false);
    });
});

test('a granted row whose publisher\'s session left before dequeue reaches nobody and completes', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        const departed = createAuthority(GRANTS);
        harness.reads.push(...grantedReads(3), () =>
            Promise.resolve({
                ...departed,
                snapshot: {
                    ...departed.snapshot,
                    activeSessions: departed.snapshot.activeSessions.filter((session) => session.sessionId !== 'alice')
                }
            }));
        const message = feedMessage({ senderId: 'alice', msgId: 'publisher-departed' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(async () => (await readRelayRows(harness, message))[0]?.status === EntityStatus.COMPLETED);
        await settle();

        assert.equal((await readRelayRows(harness, message))[0]?.status, EntityStatus.COMPLETED);
        assert.equal(readDelivered(frames.bob, message), 0);
        assert.equal(readDelivered(frames.carol, message), 0);
    });
});

test('a granted row of a room archived before dequeue reaches nobody and completes', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        const authority = createAuthority(GRANTS, { snapshotVersion: 4 });
        const { group } = authority.snapshot;
        harness.reads.push(...grantedReads(3), () =>
            Promise.resolve({
                ...authority,
                snapshot: { ...authority.snapshot, group: { ...group, status: 'archived', archived: group.updated, deleted: null } }
            }));
        const message = feedMessage({ senderId: 'alice', msgId: 'archived-room' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => harness.readCount() >= 4);
        await waitFor(async () => (await readRelayRows(harness, message))[0]?.status === EntityStatus.COMPLETED);
        await settle();

        assert.equal((await readRelayRows(harness, message))[0]?.status, EntityStatus.COMPLETED);
        assert.equal(readDelivered(frames.bob, message), 0);
        assert.equal(readDelivered(frames.carol, message), 0);
    });
});

test('a remote node\'s broad live notice on a granted topic reaches no session', async () => {
    const localBus = createLocalQueuePubSubBus();
    const remote = new JsonWebSocketServer();
    const frames = addAudience(remote);
    const grantedTopics = new WsGrantedTopicSet();
    grantedTopics.add(FEED);
    const targetResolution = new WsQueueBoxServerTargetResolution({
        socket: remote,
        targetResolver: createWsServerTargetResolver(remote, { grantedTopics })
    });
    const delivered: string[] = [];
    await installLiveWsNoticeSubscriber({
        transport: createApiV1LiveWsNoticeTransport({ mode: 'local', publisherId: 'remote', notification: null, localBus, nowMs: Date.now }),
        channel: API_V1_LIVE_WS_NOTICE_CHANNEL,
        publisherId: 'remote',
        nowMs: Date.now,
        inboundStores: [],
        // As the middleware resolves a broad notice's recipients on the receiving node.
        resolveBroadRecipientSessionIds: (message) => targetResolution.resolveOutboundRecipients(message).map((recipient) => recipient.connectionId),
        filterEligibleRecipientSessionIds: (sessionIds) => sessionIds,
        sendToTargetsWithResult: ({ message, recipientSessionIds }) => {
            delivered.push(...recipientSessionIds.map((sessionId) => `${message.route.topicId}:${sessionId}`));
        }
    });
    const origin = createApiV1LiveWsNoticeTransport({ mode: 'local', publisherId: 'origin', notification: null, localBus, nowMs: Date.now });

    for (const topicId of [FEED, 'app.news']) {
        const encoded = encodeLiveWsNotice({
            channel: API_V1_LIVE_WS_NOTICE_CHANNEL,
            publisherId: 'origin',
            scope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId },
            expiresAtMs: Date.now() + 30_000,
            audience: { mode: 'broad', targetMode: 'world' },
            message: worldMessage(topicId)
        });
        assert.equal(encoded.kind, 'inline');
        if (encoded.kind === 'inline') {
            await origin.publish(encoded.notice);
        }
    }
    await settle();

    assert.deepEqual(delivered, ['app.news:alice', 'app.news:bob', 'app.news:carol']);
    assert.equal(frames.bob.length, 0);
});

const ROUTE_TIME_CHANGES = [
    ['an unsubscribe', subscriptionReads(UNSUBSCRIBED_CAROL)],
    ['a revoke of subscribe', revokedReads()],
    // Carol's socket reopened under a new generation that has not subscribed yet: her row asserts the closed one.
    ['a reopened generation', () => Promise.resolve(createAuthority(GRANTS, { reopenedGenerations: { carol: 'client-generation-carol-reopened' } }))]
] as const;

for (const [change, routeRead] of ROUTE_TIME_CHANGES) {
    test(`${change} between socket admission and route skips the session on a live-only granted topic`, async () => {
        await withHarness({ fanout: 'live-only' }, async (harness) => {
            const frames = addAudience(harness.server);
            // Socket admission and inbox dispatch read Carol's live subscription; route's fresh read no longer finds it.
            harness.reads.push(...grantedReads(2), routeRead);
            const message = feedMessage({ senderId: 'alice', msgId: `live-route-${change.replaceAll(' ', '-')}` });

            assert.deepEqual((await harness.service.acceptIncomingMessage(message, 'alice')).right, { kind: 'admitted' });
            await waitFor(() => readDelivered(frames.bob, message) > 0);
            await settle();

            assert.equal(readDelivered(frames.bob, message), 1, change);
            assert.equal(readDelivered(frames.carol, message), 0, change);
            assert.deepEqual(readReceipts(frames.alice)[0]?.expectedRecipientPeerIds, ['bob', 'carol'], change);
        });
    });
}

test('only subscribed sessions receive a granted publication', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        await withHarness({ fanout }, async (harness) => {
            const frames = addAudience(harness.server);
            // Carol holds subscribe but has not subscribed.
            harness.reads.push(subscriptionReads(UNSUBSCRIBED_CAROL));
            const message = feedMessage({ senderId: 'alice', msgId: `subscribed-only-${fanout}` });

            await harness.service.acceptIncomingMessage(message, 'alice');
            await waitFor(() => readDelivered(frames.bob, message) > 0);
            await settle();

            assert.equal(readDelivered(frames.bob, message), 1, fanout);
            assert.equal(readDelivered(frames.carol, message), 0, fanout);
            assert.deepEqual(readReceipts(frames.alice)[0]?.expectedRecipientPeerIds, ['bob'], fanout);
        });
    }
});

for (const step of ['single-instance dequeue', 'cluster send'] as const) {
    test(`an unsubscribe between enqueue and dequeue skips the session at ${step}`, async () => {
        await withHarness({ fanout: 'outbox', cluster: step === 'cluster send' }, async (harness) => {
            const frames = addAudience(harness.server);
            // Admission, inbox dispatch and route read Carol's subscription; her unsubscribe commits before the re-check.
            harness.reads.push(...grantedReads(3), subscriptionReads(UNSUBSCRIBED_CAROL));
            const message = feedMessage({ senderId: 'alice', msgId: `unsubscribed-${step.replaceAll(' ', '-')}` });

            assert.deepEqual((await harness.service.acceptIncomingMessage(message, 'alice')).right, { kind: 'admitted' });
            await waitFor(() => readDelivered(frames.bob, message) > 0);
            await settle();

            assert.equal(readDelivered(frames.bob, message), 1);
            assert.equal(readDelivered(frames.carol, message), 0);
        });
    });
}

test('an unsubscribe between enqueue and dequeue skips the session at repair', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        // The first dequeue sends to both subscribers; neither acknowledges, and Carol unsubscribes before the retry.
        harness.reads.push(...grantedReads(4), subscriptionReads(UNSUBSCRIBED_CAROL));
        const message = {
            ...feedMessage({ senderId: 'alice', msgId: 'repaired-unsubscribe' }),
            qos: { ack: { algo: 'receiver', opts: { timeoutMs: 50 } } }
        } as const;

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) >= 2);
        await settle();

        assert.equal(readDelivered(frames.bob, message) >= 2, true);
        assert.equal(readDelivered(frames.carol, message), 1);
    });
});

test('a session that re-subscribed under a new generation between enqueue and dequeue is not sent the old row', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        // Carol's socket reopened after route: her live client generation and her renewed subscription both moved on.
        harness.reads.push(...grantedReads(3), subscriptionReads({ ...SUBSCRIBED, carol: 'client-generation-carol-reopened' }));
        const message = feedMessage({ senderId: 'alice', msgId: 'resubscribed-generation' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) > 0);
        await settle();

        assert.equal(readDelivered(frames.bob, message), 1);
        assert.equal(readDelivered(frames.carol, message), 0);
    });
});

test('a held row for a session whose generation changed is not sent when its socket opens', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        addConnection(harness.server, 'alice');
        for (const sessionId of ['bob', 'carol']) {
            harness.server.expectedConnections.expect({ id: sessionId, generationId: 'generation', expiresAtEpochMs: Date.now() + 60_000 });
        }
        // Admission, dispatch, route and the dequeue read the first generations; the held re-checks read Carol's new one.
        harness.reads.push(...grantedReads(4), subscriptionReads({ ...SUBSCRIBED, carol: 'client-generation-carol-reopened' }));
        const message = feedMessage({ senderId: 'alice', msgId: 'held-generation' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => harness.readCount() >= 4);
        await settle();
        const bob = openLateConnection(harness.server, 'bob');
        const carol = openLateConnection(harness.server, 'carol');
        await waitFor(() => readDelivered(bob, message) > 0);
        await settle();

        assert.equal(readDelivered(bob, message), 1);
        assert.equal(readDelivered(carol, message), 0);
    });
});

test('a granted outbox row without captured generations sends nobody', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        const message = feedMessage({ senderId: SERVER_PEER_ID, msgId: 'captured-without-generations' });

        const admitted = await harness.service.enqueueOutboxIfAbsent(message, {
            admittedAudience: ['bob', 'carol'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: undefined
        });
        await waitFor(async () => (await readRelayRows(harness, message))[0]?.status === EntityStatus.COMPLETED);
        await settle();

        assert.equal(admitted.verdict.kind, 'admitted');
        assert.equal((await readRelayRows(harness, message))[0]?.status, EntityStatus.COMPLETED);
        assert.equal(readDelivered(frames.bob, message), 0);
        assert.equal(readDelivered(frames.carol, message), 0);
    });
});

test('an unsubscribe the re-check finds records the dropped session outside the audience, expected set unchanged', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        harness.reads.push(...grantedReads(3), subscriptionReads(UNSUBSCRIBED_CAROL));
        const message = feedMessage({ senderId: 'alice', msgId: 'receipted-unsubscribe' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) > 0);
        await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
        await waitFor(() => readReceipts(frames.alice).some((receipt) => receipt.phase === 'complete'));

        assertOutsideAudienceReceipt(readReceipts(frames.alice), { confirmed: ['bob'], outside: ['carol'] });
        assert.equal(readDelivered(frames.carol, message), 0);
    });
});

test('a subscribed session live on another instance is expected and recorded by the dequeue, never judged outside by this instance', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        // Carol's live session is on another instance: the room's live generations carry hers, this instance has no socket of hers.
        const frames = { alice: addConnection(harness.server, 'alice'), bob: addConnection(harness.server, 'bob') };
        // A tracked row, so the dequeue records each recipient's position on the track.
        const message = { ...feedMessage({ senderId: 'alice', msgId: 'receipted-elsewhere' }), ordering: { orderingKey: FEED, epoch: 1, seq: 1 } };

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) > 0);
        await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
        await settle();

        const receipts = readReceipts(frames.alice);
        assert.deepEqual(receipts[0]?.expectedRecipientPeerIds, ['bob', 'carol']);
        assert.equal(receipts.some((receipt) => receipt.phase === 'complete'), false);
        assert.equal(receipts.some((receipt) => receipt.outsideAudienceRecipientPeerIds.includes('carol')), false);
        assert.deepEqual((await harness.stores.admissionStore.readStoredMessage(message.id.msgId))?.sentPositions, { bob: 0, carol: 0 });
    });
});

test('a captured session live nowhere is outside at the dequeue, the receipt completing on the other recipient', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = { alice: addConnection(harness.server, 'alice'), bob: addConnection(harness.server, 'bob') };
        // Admission, inbox dispatch and route read Carol live; her last generation ended before the dequeue.
        harness.reads.push(...grantedReads(3), () => Promise.resolve(withoutLiveGeneration(createAuthority(GRANTS), 'carol')));
        const message = { ...feedMessage({ senderId: 'alice', msgId: 'live-nowhere-at-dequeue' }), ordering: { orderingKey: FEED, epoch: 1, seq: 1 } };

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) > 0);
        await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
        await waitFor(() => readReceipts(frames.alice).some((receipt) => receipt.phase === 'complete'));

        assertOutsideAudienceReceipt(readReceipts(frames.alice), { confirmed: ['bob'], outside: ['carol'] });
        assert.deepEqual((await harness.stores.admissionStore.readStoredMessage(message.id.msgId))?.sentPositions, { bob: 0 });
    });
});

test('a captured session live at the dequeue and live nowhere at the retry is recorded outside by the retry, the receipt completing', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = { alice: addConnection(harness.server, 'alice'), bob: addConnection(harness.server, 'bob') };
        // The first dequeue finds Carol live on another instance; her last generation ends before the retry's re-check.
        harness.reads.push(...grantedReads(4), () => Promise.resolve(withoutLiveGeneration(createAuthority(GRANTS), 'carol')));
        const message = {
            ...feedMessage({ senderId: 'alice', msgId: 'live-nowhere-at-retry' }),
            qos: { ack: { algo: 'receiver', opts: { timeoutMs: 50 } } }
        } as const;

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) > 0);
        await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
        await waitFor(() => readReceipts(frames.alice).some((receipt) => receipt.phase === 'complete'));

        assertOutsideAudienceReceipt(readReceipts(frames.alice), { confirmed: ['bob'], outside: ['carol'] });
    });
});

test('a receipt retry records outside only the recipients it still waits on, never one that confirmed', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        // The publish and the first dequeue read both subscribers live; Bob confirms, Carol does not, and neither has a
        // live generation at the retry.
        harness.reads.push(
            ...grantedReads(2),
            () => Promise.resolve(withoutLiveGeneration(withoutLiveGeneration(createAuthority(GRANTS), 'bob'), 'carol'))
        );
        const message = {
            ...feedMessage({ senderId: SERVER_PEER_ID, msgId: 'retry-after-confirm' }),
            qos: { ack: { algo: 'receiver', opts: { timeoutMs: 50 } } }
        } as const;
        const receipt = { originPeerId: SERVER_PEER_ID, msgId: 'retry-after-confirm' };

        setSystemTime(Date.now());
        await harness.router.publish({ message, fanout: 'outbox', producerId: PRODUCER });
        await waitFor(() => readDelivered(frames.bob, message) > 0);
        await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
        await waitFor(async () => (await harness.record.read(receipt)).right?.tally.confirmedRecipientPeerIds.includes('bob') === true);
        await moveClockToReceiptRetry(harness, receipt);
        await waitFor(async () => (await harness.stores.admissionStore.readReceiptState(receipt))?.outsideAudiencePeerIds.includes('carol') === true);
        await settle();

        assert.deepEqual((await harness.stores.admissionStore.readReceiptState(receipt))?.outsideAudiencePeerIds, ['carol']);
        assert.equal(await harness.stores.admissionStore.readPendingAck(receipt), undefined);
    });
});

test('a members-topic outbox row is narrowed by the durable filter only', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        const frames = addAudience(harness.server);
        // No principal holds a grant on room.chat: the row is a members row, so no grant decides its sends.
        harness.reads.push(() => Promise.resolve(createAuthority({})));
        const message = feedMessage({ senderId: 'alice', msgId: 'members-row', topicId: MEMBERS_TOPIC });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) > 0 && readDelivered(frames.carol, message) > 0);

        assert.equal(readDelivered(frames.bob, message), 1);
        assert.equal(readDelivered(frames.carol, message), 1);
        // Admission, dispatch and route read the room; the dequeue reads the room's live generations once.
        assert.equal(harness.readCount(), 4);
    });
});

test('a granted cluster row reads the publication authority once per dequeue attempt', async () => {
    await withHarness({ fanout: 'outbox', cluster: true }, async (harness) => {
        const frames = addAudience(harness.server);
        const message = feedMessage({ senderId: 'alice', msgId: 'cluster-single-probe' });

        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(frames.bob, message) > 0 && readDelivered(frames.carol, message) > 0);
        await settle();

        assert.equal(readDelivered(frames.bob, message), 1);
        assert.equal(readDelivered(frames.carol, message), 1);
        // Admission, dispatch and route read the room; the dequeue re-checks it once, and the publisher's send reuses that.
        assert.equal(harness.readCount(), 4);
    });
});

for (const [ack, delivery] of OVER_WIRE_LIMIT_DELIVERIES) {
    test(`a granted publication reaches each of 257 subscribed sessions once, with no audience on the wire (${ack})`, async () => {
        await withHarness({ fanout: 'outbox' }, async (harness) => {
            const frames = new Map(
                ['alice', 'bystander', ...OVER_WIRE_LIMIT_SUBSCRIBER_IDS].map((sessionId) => [sessionId, addConnection(harness.server, sessionId)])
            );
            const framesOf = (sessionId: string) => readOpenedFrames(frames, sessionId);
            harness.reads.push(() => Promise.resolve(createOverWireLimitAuthority()));
            const message: ALMessage = { ...feedMessage({ senderId: 'alice', msgId: `over-wire-limit-${ack}` }), delivery };
            // No receipt opens for more than 256 recipients, and the server warns that it opened none.
            const warning = ack === 'receiver' ? spyOn(console, 'warn').mockImplementation(() => {}) : undefined;
            try {
                assert.deepEqual((await harness.service.acceptIncomingMessage(message, 'alice')).right, { kind: 'admitted' });
                await waitFor(() => OVER_WIRE_LIMIT_SUBSCRIBER_IDS.every((sessionId) => readDelivered(framesOf(sessionId), message) > 0));
                await settle();
            }
            finally {
                warning?.mockRestore();
            }

            const receivedOnce = OVER_WIRE_LIMIT_SUBSCRIBER_IDS.filter((sessionId) => readDelivered(framesOf(sessionId), message) === 1);
            assert.deepEqual(receivedOnce, OVER_WIRE_LIMIT_SUBSCRIBER_IDS);
            const copies = OVER_WIRE_LIMIT_SUBSCRIBER_IDS.flatMap((sessionId) => readCopies(framesOf(sessionId), message));
            assert.equal(copies.every(({ targets }) => targets?.mode === 'broadcast' && targets.recipientPeerIds === undefined), true);
            assert.equal(readDelivered(framesOf('alice'), message), 0);
            assert.equal(readDelivered(framesOf('bystander'), message), 0);
            assert.deepEqual(readReceipts(framesOf('alice')), []);
            assert.deepEqual(readNackReasons(framesOf('alice'), message), []);
        });
    });
}

/** Carol's session signs in on another instance: her subscription is a new one, her membership the same. */
const KEPT_ELSEWHERE_CHECKS = [
    { topicId: FEED, refused: true },
    { topicId: MEMBERS_TOPIC, refused: true },
    { topicId: MEMBERS_TOPIC, refused: false }
] as const;

const KEPT_COPY_REFUSALS: readonly KeptCopyRead[] = [
    { fact: 'the grant is revoked', topicId: FEED, read: revokedReads() },
    { fact: 'the topic is unsubscribed', topicId: FEED, read: subscriptionReads(UNSUBSCRIBED_CAROL) },
    {
        fact: 'the new connection subscribed anew',
        topicId: FEED,
        read: subscriptionReads({ ...SUBSCRIBED, carol: 'client-generation-carol-reopened' })
    },
    { fact: 'the member is removed', topicId: MEMBERS_TOPIC, read: carolReads({ member: { status: 'removed' } }) },
    { fact: 'the member is banned', topicId: MEMBERS_TOPIC, read: carolReads({ member: { status: 'banned' } }) },
    { fact: 'the room is archived', topicId: MEMBERS_TOPIC, read: carolReads({ group: { status: 'archived' } }) },
    { fact: 'the room has no current snapshot', topicId: MEMBERS_TOPIC, read: () => Promise.resolve(undefined) }
];

for (const { fact, topicId, read } of KEPT_COPY_REFUSALS) {
    test(`a kept copy is not sent, and recorded outside the audience, when ${fact} (${topicId})`, async () => {
        await withHarness({ fanout: 'outbox' }, async (harness) => {
            const frames = { alice: addConnection(harness.server, 'alice'), bob: addConnection(harness.server, 'bob') };
            const message = feedMessage({ senderId: 'alice', msgId: 'kept-copy-refused', topicId });
            await keepCopyForCarol(harness, message);

            harness.recheck.read = read;
            const carol = addConnection(harness.server, 'carol');
            await harness.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');
            await waitFor(() => readReceipts(frames.alice).some((receipt) => receipt.phase === 'complete'));

            assertOutsideAudienceReceipt(readReceipts(frames.alice), { confirmed: ['bob'], outside: ['carol'] });
            assert.equal(readDelivered(carol, message), 0);
            assert.deepEqual(await readUnfinishedCopies(harness, message), []);
        });
    });
}

test('a kept copy is sent once when the member is not present in the room yet', async () => {
    await withHarness({ fanout: 'outbox' }, async (harness) => {
        addConnection(harness.server, 'alice');
        addConnection(harness.server, 'bob');
        const message = feedMessage({ senderId: 'alice', msgId: 'kept-copy-delivered', topicId: MEMBERS_TOPIC });
        await keepCopyForCarol(harness, message);

        harness.recheck.read = carolReads({ present: false });
        const carol = addConnection(harness.server, 'carol');
        await waitFor(() => readDelivered(carol, message) > 0);
        await settle();

        assert.equal(readDelivered(carol, message), 1);
        assert.deepEqual(await readUnfinishedCopies(harness, message), []);
    });
});

const FAILED_SEND_CHECKS: readonly FailedSendCheck[] = [
    { fact: 'the grant is revoked', topicId: FEED, read: revokedReads(), delivered: 0 },
    { fact: 'the member is removed', topicId: MEMBERS_TOPIC, read: carolReads({ member: { status: 'removed' } }), delivered: 0 },
    { fact: 'the publisher may no longer publish', topicId: FEED, read: publisherReads({ mayPublish: false }), delivered: 0 },
    { fact: 'the subscription still holds', topicId: FEED, read: subscriptionReads(SUBSCRIBED), delivered: 1 },
    { fact: 'the publisher has no session in the room', topicId: FEED, read: publisherReads({ present: false }), delivered: 1 },
    { fact: 'the publisher has no session in the room', topicId: MEMBERS_TOPIC, read: publisherReads({ present: false }), delivered: 1 }
];

for (const { fact, topicId, read, delivered } of FAILED_SEND_CHECKS) {
    test(`a copy whose send failed is ${delivered === 0 ? 'not sent' : 'sent once'} by its next attempt when ${fact} (${topicId})`, async () => {
        await withHarness({ fanout: 'outbox' }, async (harness) => {
            const frames = addAudience(harness.server);
            const message = receiptWaitMessage('failed-send', topicId, 30_000);
            await failFirstSendToCarol(harness, message, read);

            await waitFor(async () => (await readUnfinishedCopies(harness, message)).length === 0);

            assert.equal(readDelivered(frames.carol, message), delivered);
        });
    });
}

for (const topicId of [FEED, MEMBERS_TOPIC]) {
    test(`a copy whose send failed is sent again at once on the judgement of its plan (${topicId})`, async () => {
        await withHarness({ fanout: 'outbox' }, async (harness) => {
            const frames = addAudience(harness.server);
            const message = feedMessage({ senderId: 'alice', msgId: 'failed-send-at-once', topicId });
            let readsAtFirstSend = 0;
            spyOn(harness.server.connections.get('carol')!.socket, 'send').mockImplementationOnce(() => {
                readsAtFirstSend = harness.readCount();
                return DROPPED_FRAME;
            });

            await harness.service.acceptIncomingMessage(message, 'alice');
            await waitFor(() => readDelivered(frames.carol, message) > 0);

            assert.equal(harness.readCount(), readsAtFirstSend);
        });
    });

    test(`a kept copy is checked before it is sent when the clock it was planned by is ahead (${topicId})`, async () => {
        await withHarness({ fanout: 'outbox' }, async (harness) => {
            const nowMs = Date.now();
            addConnection(harness.server, 'alice');
            addConnection(harness.server, 'bob');
            setSystemTime(nowMs + 1_000);
            const message = feedMessage({ senderId: 'alice', msgId: 'planned-ahead', topicId });
            await keepCopyForCarol(harness, message);

            harness.recheck.read = toCarolRefusal(topicId);
            setSystemTime(nowMs + 500);
            const carol = addConnection(harness.server, 'carol');
            setSystemTime(nowMs + 1_500);
            await waitFor(async () => (await readUnfinishedCopies(harness, message)).length === 0);

            assert.equal(readDelivered(carol, message), 0);
        });
    });

    test(`a copy whose check cannot read waits, and is sent once the check reads again (${topicId})`, async () => {
        await withHarness({ fanout: 'outbox' }, async (harness) => {
            const frames = addAudience(harness.server);
            const message = receiptWaitMessage('kept-copy-unread', topicId, 30_000);
            let failedReads = 0;
            await failFirstSendToCarol(harness, message, () => {
                failedReads += 1;
                return Promise.reject(new Error('room read failed'));
            });

            await waitFor(() => failedReads >= 2);
            assert.equal(readDelivered(frames.carol, message), 0);
            assert.equal((await readUnfinishedCopies(harness, message)).length, 1);

            harness.recheck.read = subscriptionReads(SUBSCRIBED);
            await waitFor(() => readDelivered(frames.carol, message) > 0);
            await settle();

            assert.equal(readDelivered(frames.carol, message), 1);
        });
    });

    test(`a kept copy is not sent to a member whose account was blocked (${topicId})`, async () => {
        await withHarness({ fanout: 'outbox' }, async (harness) => {
            const frames = addAudience(harness.server);
            const message = receiptWaitMessage('blocked-account', topicId, 30_000);
            // The block ends her session, not her membership: every read of the room still finds her in it.
            await failFirstSendToCarol(harness, message, subscriptionReads(SUBSCRIBED));

            logOutBlockedAccount(harness.service, 'carol');
            const [atLogout] = await readUnfinishedCopies(harness, message);
            await waitFor(async () => {
                const [copy] = await readUnfinishedCopies(harness, message);
                return copy !== undefined && copy.dequeueAudit.nextTs?.epochMilliseconds !== atLogout?.dequeueAudit.nextTs?.epochMilliseconds;
            });

            assert.equal(harness.server.connections.get('carol')?.isOpen, false);
            assert.equal(readDelivered(frames.carol, message), 0);
        });
    });

    test(`a copy that has waited two seconds for its first send is checked again before it is sent (${topicId})`, async () => {
        await withHarness({ fanout: 'outbox' }, async (harness) => {
            const frames = addAudience(harness.server);
            const message = feedMessage({ senderId: 'alice', msgId: 'waited-in-line', topicId });
            setSystemTime(Date.now());
            const bob = harness.server.connections.get('bob')!.socket;
            const send = bob.send.bind(bob);
            // Bob's copy goes first; Carol's waits behind it.
            spyOn(bob, 'send').mockImplementationOnce((frame) => {
                setSystemTime(Date.now() + 2_000);
                harness.recheck.read = toCarolRefusal(topicId);
                return send(frame);
            });

            await harness.service.acceptIncomingMessage(message, 'alice');
            await waitFor(() => readDelivered(frames.bob, message) > 0);
            await waitFor(async () => (await readUnfinishedCopies(harness, message)).length === 0);

            assert.equal(readDelivered(frames.carol, message), 0);
        });
    });

    for (const cluster of [false, true]) {
        test(`copies planned again for a missing receipt are judged by one read of the room (${topicId}, cluster ${cluster})`, async () => {
            await withHarness({ fanout: 'outbox', cluster }, async (harness) => {
                const frames = addAudience(harness.server);
                const message = receiptWaitMessage('second-copy', topicId, 50);
                await harness.service.acceptIncomingMessage(message, 'alice');
                await waitFor(() => readDelivered(frames.bob, message) >= 1 && readDelivered(frames.carol, message) >= 1);
                const readsOfFirstCopies = harness.readCount();

                await waitFor(() => readDelivered(frames.bob, message) >= 2 && readDelivered(frames.carol, message) >= 2);

                assert.equal(harness.readCount(), readsOfFirstCopies + 1);
            });
        });
    }

    for (const cluster of [false, true]) {
        test(`no second copy is planned for a member who may no longer read it (${topicId}, cluster ${cluster})`, async () => {
            await withHarness({ fanout: 'outbox', cluster }, async (harness) => {
                const frames = addAudience(harness.server);
                harness.recheck.read = entitledOnceThen(toCarolRefusal(topicId));
                const message = receiptWaitMessage('second-copy', topicId, 50);

                await harness.service.acceptIncomingMessage(message, 'alice');
                await waitFor(() => readDelivered(frames.bob, message) >= 2);
                await settle();

                assert.equal(readDelivered(frames.carol, message), 1);
            });
        });
    }
}

for (const { topicId, refused } of KEPT_ELSEWHERE_CHECKS) {
    test(`a kept copy another instance planned is checked by the one that sends it (${topicId}, ${refused ? 'refused' : 'sent'})`, async () => {
        await withHarness({ fanout: 'outbox', cluster: true }, async (planning) => {
            addConnection(planning.server, 'alice');
            addConnection(planning.server, 'bob');
            // Long enough that the receipt still waits when the second instance takes the copy.
            const message = receiptWaitMessage('kept-copy-elsewhere', topicId, 500);
            await keepCopyForCarol(planning, message, 'second');
            await planning.service.acceptIncomingMessage(receiverAck(message, 'bob'), 'bob');

            await planning.engine.stop();

            planning.recheck.read = refused ? toCarolRefusal(topicId) : carolReads({ present: false });
            await withHarness({ fanout: 'outbox', cluster: true, cell: planning.cell }, async (sending) => {
                const carol = addConnection(sending.server, 'carol');
                await waitFor(async () => (await readUnfinishedCopies(sending, message)).length === 0);

                assert.equal(readDelivered(carol, message), refused ? 0 : 1);
            });
        });
    });
}

async function withHarness(
    input: GrantedDeliveryHarnessInput,
    body: (harness: GrantedDeliveryHarness) => Promise<void>
): Promise<void> {
    const harness = await createHarness(input);
    let bodyFailure: Error | undefined;
    try {
        await body(harness);
    }
    catch (caught) {
        bodyFailure = toError(caught);
    }
    const disposed = await Promise.allSettled([harness.service.dispose(), harness.engine.stop()]);
    if (bodyFailure) {
        throw bodyFailure;
    }
    for (const disposal of disposed) {
        if (disposal.status === 'rejected') {
            throw disposal.reason;
        }
    }
}

async function createHarness(input: GrantedDeliveryHarnessInput): Promise<GrantedDeliveryHarness> {
    const server = new JsonWebSocketServer();
    const cell = input.cell ?? createGrantedDeliveryCell();
    const { stores, receiptRecordStores, roomReads } = cell;
    const grantedTopics = new WsGrantedTopicSet();
    const filters = input.withoutRecheck === true ? undefined : createRecipientEligibilityFilters(server, grantedTopics, roomReads);

    const publisherId = crypto.randomUUID();
    const publisher = input.cluster === true
        ? createQueueBoxPubSubOutboxPublisher({
            bridge: createLocalQueuePubSubBridge({ bus: cell.bus, ignoredPublisherId: publisherId }),
            channel: 'granted',
            publisherId,
            capturedRecipientEligibilityFilters: filters
        })
        : undefined;
    const engine = new InboxOutboxEngine();
    const service = createGrantedDeliveryService({ server, engine, stores, receiptRecordStores, grantedTopics, filters, publisher });
    const router = createGrantedDeliveryRouter({ service, grantedTopics, roomReads, fanout: input.fanout });
    if (publisher !== undefined) {
        await installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: service });
    }

    engine.start();
    return {
        engine,
        service,
        router,
        server,
        stores,
        record: new ALReceiptRecord({ ...receiptRecordStores, nowMs: Date.now }),
        reads: roomReads.reads,
        recheck: roomReads.recheck,
        readCount: roomReads.readCount,
        cell
    };
}

function createGrantedDeliveryCell(): GrantedDeliveryCell {
    return {
        stores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage }),
        receiptRecordStores: createInMemoryALReceiptRecordStores('room-granted-delivery', Date.now),
        roomReads: createRoomAuthorityReads(),
        bus: createLocalQueuePubSubBus()
    };
}

function createRoomAuthorityReads(): RoomAuthorityReads {
    const reads: RoomRead[] = [];
    const recheck: RecheckRead = { read: undefined };
    let readCount = 0;
    const readRoom = (ref: GroupRef) => {
        assert.deepEqual(ref, ROOM);
        readCount += 1;
        const next = reads.length > 1 ? reads.shift()! : reads[0];
        return next === undefined ? Promise.resolve(createAuthority(GRANTS)) : next();
    };
    return {
        reads,
        recheck,
        readCount: () => readCount,
        readRoom,
        readRecheckRoom: (ref) => recheck.read?.() ?? readRoom(ref)
    };
}

/**
 * The API's D498 re-check filters over the harness's reads: the durable one at the dequeue, and the local one at a send,
 * which like the socket filter admits only sockets open here.
 */
function createRecipientEligibilityFilters(
    server: JsonWebSocketServer,
    grantedTopics: WsGrantedTopicSet,
    roomReads: RoomAuthorityReads
): WsCapturedRecipientEligibilityFilters {
    const filterOpenSessionIds = (sessionIds: readonly string[]) => sessionIds.filter((sessionId) => server.connections.get(sessionId)?.isOpen === true);
    return {
        durable: (captured) =>
            filterDurablyLiveWsSessionIds({
                ...captured,
                grantedTopics,
                serverPeerId: SERVER_PEER_ID,
                readPublicationAuthority: roomReads.readRecheckRoom,
                readPrincipalSessions: () => Promise.resolve(undefined),
                nowEpochMs: Date.now()
            }),
        local: (captured) =>
            filterGrantedWsRecipientSessionIds({
                ...captured,
                durableEligibleSessionIds: filterOpenSessionIds(captured.candidateSessionIds),
                grantedTopics,
                serverPeerId: SERVER_PEER_ID,
                departedPublisher: 'refused',
                readPublicationAuthority: roomReads.readRecheckRoom,
                nowEpochMs: Date.now()
            }),
        socket: (captured) => Promise.resolve(filterOpenSessionIds(captured.candidateSessionIds)),
        roomAudience: (candidates) =>
            filterRoomAudienceWsSessionIds({ ...candidates, readPublicationAuthority: roomReads.readRecheckRoom, nowEpochMs: Date.now() }),
        keptCopy: (captured) =>
            filterKeptCopyWsSessionIds({
                ...captured,
                principalIdBySessionId: new Map(filterOpenSessionIds(captured.candidateSessionIds).map((sessionId) => [sessionId, sessionId])),
                grantedTopics,
                serverPeerId: SERVER_PEER_ID,
                readPublicationAuthority: roomReads.readRecheckRoom,
                nowEpochMs: Date.now()
            })
    };
}

interface GrantedDeliveryServiceInput {
    readonly server: JsonWebSocketServer;
    readonly engine: InboxOutboxEngine;
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly receiptRecordStores: ALReceiptRecordStores;
    readonly grantedTopics: WsGrantedTopicSet;
    /** Absent in the half-wired composition, which has no D498 re-check port. */
    readonly filters: WsCapturedRecipientEligibilityFilters | undefined;
    /** Absent on a single instance. */
    readonly publisher: QueueBoxPubSubOutboxPublisher | undefined;
}

/** The WS server of one instance, whose target resolver reads Alice, Bob and Carol in the room whatever a test queues. */
function createGrantedDeliveryService(
    { server, engine, stores, receiptRecordStores, grantedTopics, filters, publisher }: GrantedDeliveryServiceInput
): WsQueueBoxServerService {
    return createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher?.publish,
        inboundVolatileStores: undefined,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        receiptRecordStores,
        socket: server,
        name: SERVER_PEER_ID,
        forwardsRoomScopedMessages: false,
        readAuthenticatedConnectionScope: (connection) =>
            server.connections.get(connection.id) === connection
                ? { scope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId }, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        targetResolver: createWsServerTargetResolver(server, { findGroupSnapshotByRef: () => createSnapshot(GRANTS), grantedTopics }),
        capturedRecipientEligibilityFilters: filters
    });
}

interface GrantedDeliveryRouterInput {
    readonly service: WsQueueBoxServerService;
    readonly grantedTopics: WsGrantedTopicSet;
    readonly roomReads: RoomAuthorityReads;
    readonly fanout: RallarServerWsFanout;
}

/** The API's room authorizer and server-publish audience over the harness's reads, the granted feed and the members topic. */
function createGrantedDeliveryRouter({ service, grantedTopics, roomReads, fanout }: GrantedDeliveryRouterInput): RallarServerWsRouter {
    const readCurrentSnapshot = async (ref: GroupRef) => (await roomReads.readRoom(ref))?.snapshot;
    const router = new RallarServerWsRouter(service, {
        grantedTopics,
        fastMessages: NO_FAST_MESSAGES,
        authorizeRoomMessage: createApiV1RoomWsAuthorizer(
            { readCurrentSnapshot, readCurrentPublicationAuthority: roomReads.readRoom },
            { readLifecyclePolicy: () => Promise.resolve({ status: 'absent' }) }
        ),
        readServerPublishAudience: createServerPublishRoomAudienceReader({
            readGroupSnapshot: readCurrentSnapshot,
            readPublicationAuthority: roomReads.readRoom,
            nowEpochMs: Date.now
        })
    });
    router.defineTopic({ topicId: FEED, scope: 'room', participation: 'granted', serverProducerIds: [PRODUCER], fanout });
    router.defineTopic({ topicId: MEMBERS_TOPIC, scope: 'room', participation: 'members', fanout });
    router.install();
    return router;
}

function grantedReads(count: number, subscriptions: Subscriptions = SUBSCRIBED): RoomRead[] {
    return Array.from({ length: count }, () => () => Promise.resolve(createAuthority(GRANTS, { subscriptions })));
}

function revokedReads(): RoomRead {
    return () => Promise.resolve(createAuthority(REVOKED_CAROL, { snapshotVersion: 4 }));
}

function subscriptionReads(subscriptions: Subscriptions): RoomRead {
    return () => Promise.resolve(createAuthority(GRANTS, { subscriptions }));
}

/** The room once Carol may no longer read the topic. */
function toCarolRefusal(topicId: string): RoomRead {
    return topicId === FEED ? revokedReads() : carolReads({ member: { status: 'removed' } });
}

/** The dequeue finds Carol entitled; every read after it is `next`. */
function entitledOnceThen(next: RoomRead): RoomRead {
    const entitled = grantedReads(1);
    return () => (entitled.shift() ?? next)();
}

/** The room holds sessions of active members alone, and none once it is not active. */
function carolReads({ member, group, present = member === undefined && group === undefined }: CarolReadInput): RoomRead {
    const { snapshot, ...rest } = createAuthority(GRANTS, { snapshotVersion: 4 });
    const authority = {
        ...rest,
        snapshot: {
            ...snapshot,
            group: { ...snapshot.group, ...group } as GroupSnapshot['group'],
            members: snapshot.members.map((entry) => entry.principalId === 'carol' ? { ...entry, ...member } as GroupMember : entry),
            activeSessions: snapshot.activeSessions.filter((session) => present || session.sessionId !== 'carol')
        }
    };
    return () => Promise.resolve(present ? authority : withoutLiveGeneration(authority, 'carol'));
}

/** The room as Alice's own right to publish or presence changes; Bob and Carol stay entitled. */
function publisherReads({ mayPublish = true, present = true }: PublisherReadInput): RoomRead {
    const { snapshot, ...rest } = createAuthority(mayPublish ? GRANTS : { ...GRANTS, alice: undefined }, { snapshotVersion: 4 });
    const activeSessions = snapshot.activeSessions.filter((session) => present || session.sessionId !== 'alice');
    return () => Promise.resolve({ ...rest, snapshot: { ...snapshot, activeSessions } });
}

interface CreateAuthorityOptions {
    readonly snapshotVersion?: number;
    readonly subscriptions?: Subscriptions;
    /** A session's live client generation where it differs from the one its subscription asserts. */
    readonly reopenedGenerations?: Subscriptions;
    /** The room's members, each a live session of the principal of the same name: Alice, Bob and Carol unless named. */
    readonly principalIds?: readonly string[];
}

/** The room's snapshot with each subscribed session's live feed row, asserted by its one live client generation unless reopened. */
function createAuthority(grants: Grants, options: CreateAuthorityOptions = {}): GroupPublicationAuthority {
    const snapshot = createSnapshot(grants, options.snapshotVersion, options.principalIds);
    const subscriptions = Object.entries(options.subscriptions ?? SUBSCRIBED);
    return {
        snapshot,
        subscriptions: subscriptions.map(([sessionId, connectionGenerationId]): GroupTopicSubscription => ({
            sessionId,
            principalId: sessionId,
            topicId: FEED,
            connectionGenerationId,
            leaseExpiresAtEpochMs: Date.now() + 120_000
        })),
        liveSessionGenerations: Object.fromEntries(
            subscriptions.map(([sessionId, generation]) => [sessionId, [options.reopenedGenerations?.[sessionId] ?? generation]])
        )
    };
}

/** The room's members, each a live session of the principal of the same name, Alice its owner. */
function createSnapshot(grants: Grants, snapshotVersion = 3, principalIds: readonly string[] = ROOM_PRINCIPAL_IDS): GroupSnapshot {
    const group = createTestGroup({ ...ROOM, snapshotVersion, presenceVersion: 1, activeMemberCount: principalIds.length });
    return {
        causalRevision: { groupRevision: snapshotVersion, presenceRevision: 1 },
        group,
        members: principalIds.map((principalId): GroupMember => ({
            ...ROOM,
            principalId,
            role: principalId === 'alice' ? 'owner' : 'member',
            status: 'active',
            joined: group.created,
            updated: group.updated,
            left: null,
            removed: null,
            banned: null,
            invitedByPrincipalId: null,
            invitationExpiresAtEpochMs: null
        })),
        activeSessions: principalIds.map((sessionId): GroupPresenceSession => ({
            ...ROOM,
            principalId: sessionId,
            sessionId,
            generationId: `generation-${sessionId}`,
            connectionGenerationId: `ws-generation-${sessionId}`,
            publicationKey: null,
            drainingAtEpochMs: null,
            generationVersion: 1,
            status: 'active',
            connectedAtEpochMs: 1,
            lastHeartbeatAtEpochMs: 2,
            expiresAtEpochMs: 4_000_000_000_000,
            disconnectedAtEpochMs: null,
            disconnectReason: null
        })),
        memberCount: principalIds.length,
        onlineMemberCount: principalIds.length,
        publicationGrants: Object.entries(grants)
            .filter((entry): entry is [string, GroupPublicationTopicPermissions] => entry[1] !== undefined)
            .map(([principalId, permissions]) => ({ ...ROOM, principalId, topics: { [FEED]: permissions }, updated: group.updated }))
    };
}

/**
 * Alice publishes and the 257 subscribers subscribe, each subscribed live. The bystander is a member that holds no grant,
 * subscribed live too, so only the grant keeps it out.
 */
function createOverWireLimitAuthority(): GroupPublicationAuthority {
    const subscriberGrants = OVER_WIRE_LIMIT_SUBSCRIBER_IDS.map((principalId) => [principalId, { publish: false, subscribe: true }] as const);
    const sessionIds = ['alice', 'bystander', ...OVER_WIRE_LIMIT_SUBSCRIBER_IDS];
    return createAuthority(
        { alice: GRANTS.alice, ...Object.fromEntries(subscriberGrants) },
        {
            subscriptions: Object.fromEntries(sessionIds.map((sessionId) => [sessionId, `client-generation-${sessionId}`])),
            principalIds: sessionIds
        }
    );
}

interface FeedMessageInput {
    readonly senderId: string;
    readonly msgId: string;
    /** A floor makes admission wait for that snapshot version. */
    readonly minSnapshotVersion?: number;
    readonly topicId?: string;
}

/** An at-least-once receiver-acknowledged room broadcast, on the granted feed unless another topic is named. */
function feedMessage({ senderId, msgId, minSnapshotVersion, topicId = FEED }: FeedMessageInput): ALMessage {
    const base = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute(topicId, ROOM.groupId, msgId),
        scope: 'room',
        typeId: 'feed.v1',
        resource: { msgId },
        options: {
            groupRef: ROOM,
            reliability: 'at-least-once',
            ack: 'receiver',
            ttlMs: 30_000,
            ...(minSnapshotVersion === undefined ? {} : { minSnapshotVersion }),
            traceId: 'trace-ws-room-granted-delivery'
        }
    });
    return { ...base, id: { ...base.id, msgId } };
}

/** A message whose copies are planned again when no receipt came in `timeoutMs`. */
function receiptWaitMessage(msgId: string, topicId: string, timeoutMs: number): ALMessage {
    return {
        ...feedMessage({ senderId: 'alice', msgId, topicId }),
        qos: { ack: { algo: 'receiver', opts: { timeoutMs } } }
    };
}

/** A server's world broadcast with a deadline, as another node publishes it live. */
function worldMessage(topicId: string): ALMessage {
    const base = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SERVER_PEER_ID,
        route: newALEventRoute(topicId, 'world', 'broad-notice'),
        scope: 'world',
        typeId: 'feed.v1',
        resource: {},
        options: {
            ttlMs: 30_000
        }
    });
    return { ...base, id: { ...base.id, msgId: `broad-${topicId}` } };
}

function receiverAck(message: ALMessage, recipient: string): ALMessage {
    return newALAckControlMessage({ v: 4, msgId: `ack-${recipient}`, senderId: recipient, ts: Date.now(), traceId: 'trace-ws-room-granted-delivery' }, {
        ackedMsgId: message.id.msgId,
        fromPeerId: recipient,
        toPeerId: message.id.senderId,
        originPeerId: message.id.senderId,
        logicalRecipientPeerId: recipient,
        carrier: 'ws',
        status: 'delivered',
        observedAtEpochMs: Date.now(),
        proof: null
    });
}

/** Connects the room's members ten seconds ago: a copy planned now is no kept one on their connections. */
function addAudience(server: JsonWebSocketServer): Readonly<Record<'alice' | 'bob' | 'carol', string[]>> {
    setSystemTime(Date.now() - 10_000);
    const frames = { alice: addConnection(server, 'alice'), bob: addConnection(server, 'bob'), carol: addConnection(server, 'carol') };
    setSystemTime();
    return frames;
}

function addConnection(server: JsonWebSocketServer, sessionId: string): string[] {
    const socket = new TestWebSocket(`ws://${sessionId}`);
    socket.open();
    attachTestWebSocket(server, new ConnectionContext({ id: sessionId, socket }));
    return socket.sent;
}

/** A socket whose upgrade the server awaited, opened now: its held sends follow. */
function openLateConnection(server: JsonWebSocketServer, sessionId: string): string[] {
    const socket = new TestWebSocket(`ws://${sessionId}`);
    attachTestWebSocket(server, new ConnectionContext({ id: sessionId, socket, generationId: 'generation' }));
    socket.open();
    return socket.sent;
}

/** The frames of a socket the test opened; an id it never opened is the test's own mistake, not an empty socket. */
function readOpenedFrames(frames: ReadonlyMap<string, string[]>, sessionId: string): string[] {
    const opened = frames.get(sessionId);
    if (opened === undefined) {
        throw new Error(`no socket was opened for ${sessionId}`);
    }
    return opened;
}

function readDelivered(frames: readonly string[], message: ALMessage): number {
    return readCopies(frames, message).length;
}

function readCopies(frames: readonly string[], message: ALMessage): readonly ALMessage[] {
    return frames.map((frame) => decodePersistedALMessage(frame))
        .filter((frame) => frame.route.topicId === message.route.topicId && frame.id.msgId === message.id.msgId);
}

function readNackReasons(frames: readonly string[], message: ALMessage): readonly string[] {
    return frames.map((frame) => decodePersistedALMessage(frame))
        .filter((frame) => frame.payload.typeId === AL_CONTROL_NACK_TYPE_ID)
        .map((frame) => decodeALNackPayload(JSON.parse(frame.payload.resource)))
        .filter((nack) => nack.msgId === message.id.msgId)
        .map((nack) => nack.reason);
}

function readReceipts(frames: readonly string[]): readonly ALReceiptPayload[] {
    return frames
        .map((frame) => decodePersistedALMessage(frame))
        .filter((frame) => frame.payload.typeId === AL_CONTROL_RECEIPT_TYPE_ID)
        .map((frame) => decodeALReceiptPayload(JSON.parse(frame.payload.resource)));
}

/** The receipt the origin reads: Bob and Carol expected from admission to completion, each confirmed or outside. */
function assertOutsideAudienceReceipt(
    receipts: readonly ALReceiptPayload[],
    expected: Readonly<{ confirmed: readonly string[]; outside: readonly string[]; }>
): void {
    const complete = receipts.find((receipt) => receipt.phase === 'complete');
    assert.deepEqual(receipts[0]?.expectedRecipientPeerIds, ['bob', 'carol']);
    assert.deepEqual(complete?.expectedRecipientPeerIds, ['bob', 'carol']);
    assert.deepEqual(complete?.confirmedRecipientPeerIds, expected.confirmed);
    assert.deepEqual(complete?.outsideAudienceRecipientPeerIds, expected.outside);
}

/**
 * Leaves one copy of the message for Carol waiting: her socket ends between the plan of it and its send. Without a
 * cluster publisher that is her first copy, with one the copy planned again for her missing receipt.
 */
async function keepCopyForCarol(
    harness: GrantedDeliveryHarness,
    message: ALMessage,
    copy: 'first' | 'second' = 'first'
): Promise<void> {
    const socket = new TestWebSocket('ws://carol');
    socket.open();
    attachTestWebSocket(harness.server, new ConnectionContext({ id: 'carol', socket }));
    if (copy === 'second') {
        await harness.service.acceptIncomingMessage(message, 'alice');
        await waitFor(() => readDelivered(socket.sent, message) > 0);
    }
    const deliveredBefore = readDelivered(socket.sent, message);
    const encode = harness.server.encode.bind(harness.server);
    const encoding = spyOn(harness.server, 'encode').mockImplementation((sent) => {
        if ((sent as Partial<ALMessage>).id?.msgId === message.id.msgId) {
            socket.disconnect(1006, '');
        }
        return encode(sent);
    });
    if (copy === 'first') {
        await harness.service.acceptIncomingMessage(message, 'alice');
    }
    const bob = harness.server.connections.get('bob')?.socket as TestWebSocket;
    await waitFor(() => readDelivered(bob.sent, message) > deliveredBefore);
    await waitFor(async () => {
        const [kept, ...others] = await readUnfinishedCopies(harness, message);
        return others.length === 0 && kept?.resource.includes('"peerId":"carol"') === true;
    });
    encoding.mockRestore();
    assert.equal(readDelivered(socket.sent, message), deliveredBefore);
}

/** Publishes the message two seconds ago and fails Carol's first copy on her open socket; her next attempt reads `next`. */
async function failFirstSendToCarol(harness: GrantedDeliveryHarness, message: ALMessage, next: RoomRead): Promise<void> {
    setSystemTime(Date.now() - 2_000);
    const carol = harness.server.connections.get('carol')!.socket;
    spyOn(carol, 'send').mockImplementationOnce(() => DROPPED_FRAME);
    await harness.service.acceptIncomingMessage(message, 'alice');
    await waitFor(async () => {
        const [copy, ...others] = await readUnfinishedCopies(harness, message);
        return others.length === 0 && copy?.dequeueAudit.nextTs !== undefined && copy.dequeueAudit.attempts > 0;
    });
    harness.recheck.read = next;
    setSystemTime();
}

/** Delivers the logout that blocking an account commits for the session. */
function logOutBlockedAccount(service: WsQueueBoxServerService, sessionId: string): void {
    const capturedAtEpochMs = Date.now();
    const session = toAuthSession(sessionId, capturedAtEpochMs);
    const command = toAccountSessionLogout({
        version: 1,
        kind: 'set-account-access',
        requestId: 'block-account',
        capturedAtEpochMs,
        administrator: toAuthSession('administrator', capturedAtEpochMs),
        target: { kind: 'client-id', clientId: session.clientId },
        status: 'disabled'
    }, session);
    const message = decodePersistedALMessage(toAuthLogoutOutbox(command, { serviceId: SERVER_PEER_ID, traceId: 'trace-block-account' }).resource);
    const { target } = toAuthLogoutProvenanceFacts(command, message);
    if (target.kind !== 'exact-invalidated-session') {
        throw new Error('a logout names the session it ends');
    }
    service.sendToTargetsWithResult({ message, sessionInvalidation: target.sessionInvalidation, sentPositions: null });
}

function toAuthSession(sessionId: string, issuedAtEpochMs: number): PersistedAuthSession {
    return {
        clientId: sessionId,
        username: sessionId,
        sessionId,
        accessTokenDigest: `digest-${sessionId}`,
        issuedAtEpochMs,
        expiresAtEpochMs: issuedAtEpochMs + 3_600_000
    };
}

async function readUnfinishedCopies(harness: GrantedDeliveryHarness, message: ALMessage) {
    const workQueue = harness.stores.workQueue;
    const rows = await Promise.all((await workQueue.getAllKeys()).map((key) => workQueue.getItem(key)));
    return rows.filter((row) =>
        row?.key.topicId === 'AL_OUTBOUND' && row.status !== EntityStatus.COMPLETED && row.resource.includes('"send-prepared"') &&
        row.resource.includes(`"msgId":"${message.id.msgId}"`)
    );
}

async function readRelayRows(harness: GrantedDeliveryHarness, message: ALMessage) {
    const workQueue = harness.stores.workQueue;
    const rows = await Promise.all((await workQueue.getAllKeys()).map((key) => workQueue.getItem(key)));
    return rows.filter((row) =>
        row !== undefined && row.key.topicId === 'AL_OUTBOUND_MESSAGE' &&
        decodePersistedALMessage(row.resource).id.msgId === message.id.msgId
    );
}

/**
 * Moves the held wall clock to the first retry of the server's own receipt. The receipt ends 175 ms after a send whose ACK
 * window is 50 ms, so on a running clock a stalled process can end it before the retry reads the room.
 */
async function moveClockToReceiptRetry(harness: GrantedDeliveryHarness, receipt: ALOutboundPendingAckRef): Promise<void> {
    await waitFor(async () => (await harness.record.read(receipt)).right?.head.phase === 'open');
    const pending = await harness.stores.admissionStore.readPendingAck(receipt);
    if (pending === undefined) {
        throw new Error(`${receipt.msgId} waits on no receipt`);
    }
    setSystemTime(pending.deadlineAtMs);
}

async function waitFor(isSettled: () => boolean | Promise<boolean>): Promise<void> {
    await waitUntil('the granted delivery to settle', isSettled);
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 60));
}

/** The authority with no live client generation of the session left: it is live on no instance. */
function withoutLiveGeneration(authority: GroupPublicationAuthority, sessionId: string): GroupPublicationAuthority {
    const { [sessionId]: _ended, ...liveSessionGenerations } = authority.liveSessionGenerations;
    return { ...authority, liveSessionGenerations };
}
