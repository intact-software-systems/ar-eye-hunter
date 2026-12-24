import { createServerWsQBoxALReceiptRecordStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts';
import { resolveServerWsQBoxALInboundRuntimeStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { computeAppOutboxInsert, writeAppOutboxInserts } from '@shared-server/rallar-system/app-outbox/app-outbox-insert.ts';
import type { PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import { toAuthorisedWsClientConnection } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { computeViewInvalidationPublication } from '@shared-server/rallar-system/websocket/outbox/compute-view-invalidation-publication.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { decodeSessionRouteNotice, type SessionRouteNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';
import { computeRuntimeStateGuardedBatchWrite } from '@shared-server/runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { writeRuntimeStateConditionalBatch } from '@shared-server/runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALInboundPendingAdmissionId } from '@shared/alm/inbound/al-inbound-pending-admission.ts';
import { toALInboundWorkKey } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { toALReceiptRecordHeadKey } from '@shared/alm/receipt-record/al-receipt-record-keys.ts';
import { toALReceiptRecordWorkKey } from '@shared/alm/receipt-record/al-receipt-record-work-entry.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';
import { spyOn, test } from 'bun:test';
import assert from 'node:assert/strict';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { putAuthorisedWsTestTicket } from '../../../../packages/tests/shared-server/rallar-system/client-state/authorised-ws-test-ticket.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/client-state/test-disconnected-session-retention.ts';
import { attachTestWebSocket } from '../../../../packages/tests/shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../packages/tests/shared/websocket/test-web-socket.ts';
import { createApiV1BackgroundTaskLifecycle } from '../../src/composition/api-v1-background-task-lifecycle.ts';
import type { ApiV1Runtime } from '../../src/composition/api-v1-runtime.ts';
import { createApiV1PartyServices } from '../../src/composition/create-api-v1-party-services.ts';
import { createApiV1Runtime, type CreateApiV1RuntimeInput } from '../../src/composition/create-api-v1-runtime.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import type { ApiV1DatabaseNotificationPort } from '../../src/db/api-v1-database-lifecycle.ts';
import { API_V1_LIVE_WS_NOTICE_CHANNEL } from '../../src/db/api-v1-live-ws-notice-transport.ts';
import { API_V1_SESSION_ROUTE_CHANNEL } from '../../src/db/create-postgres-session-route-notice-transport.ts';
import { createLocalQueuePubSubBus } from '../../src/db/local-queue-pubsub-bridge.ts';
import { releaseAuthorisedWsCloseFacts, rememberAuthorisedWsConnection } from '../../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { createRuntimeStateExpiryLifecycle } from '../../src/services/runtime-state-expiry-startup.ts';
import { createApiV1TestQueueResilience } from '../api-v1-test-queue-resilience.ts';
import { validDecodeApiV1ConfigurationInput } from '../configuration/api-v1-configuration-test-fixture.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import { waitFor } from '../db/pglite-traced-rallar-test-runtime.ts';

const SCOPE = { applicationId: 'composition-app', workspaceId: 'default' };

test('runtime rejects missing room bindings and invalid lease margins before SQL or background startup', () => {
    let effects = 0;
    const unreachable = (): never => {
        effects += 1;
        throw new Error('Unexpected startup effect');
    };
    const database: PSqlSql = Object.assign(unreachable, { begin: unreachable });
    const backgroundTasks = {
        beginStartupGeneration: unreachable,
        register: unreachable,
        stop: async () => {
            unreachable();
        }
    };
    const input = createInput(database, backgroundTasks, new NotificationPort());
    const missing = { ...input };
    Reflect.deleteProperty(missing, 'roomOwnedAppDataBindings');
    assert.throws(() => createApiV1Runtime(missing), /room-owned|Room-owned/);
    for (const attemptDeadlineMarginMs of [0, input.resilience.inbox.reservationLeaseMs, input.resilience.inbox.reservationLeaseMs + 1]) {
        assert.throws(() => createApiV1Runtime({ ...input, appInboxOptions: { nowEpochMs: Date.now, attemptDeadlineMarginMs } }), /attempt deadline margin/);
    }
    assert.equal(effects, 0);
});

test('runtime rejects retirement within a reservation even with a two-minute holder lease', () => {
    let effects = 0;
    const unreachable = (): never => {
        effects += 1;
        throw new Error('Unexpected startup effect');
    };
    const database: PSqlSql = Object.assign(unreachable, { begin: unreachable });
    const input = createInput(database, { beginStartupGeneration: unreachable, register: unreachable, stop: async () => {} }, new NotificationPort());
    const longLease = { ...input, topologyDelivery: { ...TEST_TOPOLOGY_DELIVERY, leaseDurationMs: 120_000 } };
    const longReservation = new ResourceInboxResilience({ ...input.resilience.inbox, reservationLeaseMs: 120_000 });

    assert.throws(
        () => createApiV1Runtime({ ...longLease, resilience: { ...input.resilience, inbox: longReservation } }),
        /^Error: A lapsed stream retired 120000 ms after its lapse must wait longer than the 120000 ms reservation lease$/
    );
    assert.equal(effects, 0);
});

test('real runtime commits a party notice through AppInbox and sends only to its authenticated own account', async () => {
    const fixture = await createFixture();
    try {
        const alice = await connectAccount(fixture.runtime, 'alice', fixture.releases);
        const bob = await connectAccount(fixture.runtime, 'bob', fixture.releases);
        const ref = { ...SCOPE, partyId: 'private-party' };
        const result = await fixture.parties.mutation.submit({
            command: {
                principalId: 'alice',
                sessionId: alice.session.sessionId,
                sessionIssuedAtEpochMs: alice.session.issuedAtEpochMs,
                sessionExpiresAtEpochMs: alice.session.expiresAtEpochMs,
                requestId: 'create-private-party',
                request: { ref, expectedRosterRevision: null, intent: { action: 'create' } },
                capturedAtEpochMs: null,
                policy: null
            },
            traceId: 'runtime-party-create'
        });
        assert.ok(result.right);
        const notice = await waitFor('native own-account party notice', async () => messages(alice.native, AppTopics.viewInvalidated)[0]);
        assert.equal(notice.id.senderId, fixture.runtime.wsQBoxServerService.name);
        assert.notEqual(notice.id.senderId, fixture.input.serviceId);
        assert.deepEqual(decodeViewInvalidationMessage(notice), {
            version: 1,
            resource: 'party',
            scope: SCOPE,
            principalId: 'alice',
            changeId: JSON.parse(notice.payload.resource).changeId
        });
        assert.deepEqual(messages(bob.native, AppTopics.viewInvalidated), []);
        assert.equal((await fixture.parties.reader.read(SCOPE, 'alice')).party?.ref.partyId, 'private-party');

        const corrupted = await writeCorruptPublication(fixture.sql, fixture.runtime.wsQBoxServerService.name);
        await waitFor('rejected forged account publication', async () => {
            const stored = await fixture.runtime.wsQBoxServerService.outbox.getItem(corrupted.key);
            return stored?.status === EntityStatus.NON_RETRYABLE ? stored : undefined;
        });
        assert.equal(messages(alice.native, AppTopics.viewInvalidated).length, 1);
        assert.equal(messages(bob.native, AppTopics.viewInvalidated).length, 0);
    }
    finally {
        await fixture.stop();
    }
});

test('real runtime records a connect under the stream id it holds its liveness lease under', async () => {
    const fixture = await createFixture();
    try {
        const alice = await connectAccount(fixture.runtime, 'alice', fixture.releases);
        const holderId = fixture.runtime.rtcTopologyDelivery.publisherStreamId;

        const page = await fixture.runtime.clientStateService.connectionHolders.readHolderPage({
            holderId,
            afterKey: null,
            limit: 10
        });

        assert.deepEqual(page.records.map((entry) => entry.record.connection.generationId), [alice.connection.generationId]);
        assert.deepEqual(page.records.map((entry) => entry.record.holderId), [holderId]);
    }
    finally {
        await fixture.stop();
    }
});

test('real runtime closes the socket a newer connection claims and releases it, until its cluster notices stop', async () => {
    const fixture = await createFixture();
    try {
        const { runtime, notifications } = fixture;
        const released: SessionRouteNotice[] = [];
        await notifications.listen(API_V1_SESSION_ROUTE_CHANNEL, (payload) => {
            const notice = decodeSessionRouteNotice(JSON.parse(payload), API_V1_SESSION_ROUTE_CHANNEL);
            if (notice?.kind === 'session-route-release') {
                released.push(notice);
            }
        });
        const closedByClaim: (TestWebSocket['closedWith'])[] = [];
        for (const principalId of ['alice', 'bob']) {
            const { session, connection, native } = await connectAccount(runtime, principalId, fixture.releases);
            const registered = runtime.sessionRoutes.registerConnect({
                sessionId: session.sessionId,
                generationId: connection.generationId,
                generationVersion: 1,
                predecessors: await runtime.sessionRoutes.rememberCommittedAndReadPredecessors(session.sessionId, 1),
                startedAtMs: runtime.sessionRoutes.readConnectStartMs()
            });
            // The only record is this process's own, so nothing is claimed.
            assert.deepEqual(registered, { status: 'registered', claim: undefined });

            await notifications.notify(API_V1_SESSION_ROUTE_CHANNEL, {
                kind: 'session-route-claim',
                version: 1,
                channel: API_V1_SESSION_ROUTE_CHANNEL,
                sessionId: session.sessionId,
                // Newer than any number `attachTestWebSocket` gives a socket.
                generationVersion: Number.MAX_SAFE_INTEGER,
                isOpen: true,
                awaitedHolderIds: [fixture.input.publisherStreamId]
            });
            closedByClaim.push(native.closedWith);
            runtime.stopReceivingClusterNotices();
        }

        assert.deepEqual(closedByClaim, [{ code: 1000, reason: 'connection-replaced' }, undefined]);
        assert.equal(released.length, 1);
        assert.equal(released[0]?.kind === 'session-route-release' && released[0].holderId, fixture.input.publisherStreamId);
    }
    finally {
        await fixture.stop();
    }
});

test('real runtime registers no connect once its topology delivery lease is no longer kept', async () => {
    const fixture = await createFixture();
    try {
        const { runtime } = fixture;
        const { session, connection } = await connectAccount(runtime, 'alice', fixture.releases);

        await fixture.stop();

        const registered = runtime.sessionRoutes.registerConnect({
            sessionId: session.sessionId,
            generationId: connection.generationId,
            generationVersion: 1,
            predecessors: [],
            startedAtMs: runtime.sessionRoutes.readConnectStartMs()
        });
        assert.deepEqual(registered, { status: 'lease-lapsed' });
    }
    finally {
        await fixture.stop();
    }
});

test('real runtime resubscribing either PostgreSQL listener resyncs unchanged authenticated sockets only', async () => {
    const fixture = await createFixture();
    try {
        const alice = await connectAccount(fixture.runtime, 'alice', fixture.releases);
        const anonymous = new TestWebSocket('ws://anonymous');
        anonymous.open();
        attachTestWebSocket(fixture.runtime.wsQBoxServerService.socket, new ConnectionContext({ id: 'anonymous', socket: anonymous }));
        const baseline = messages(alice.native, AppTopics.viewResync).length;
        for (
            const channel of [fixture.input.queuePubSubChannel, API_V1_LIVE_WS_NOTICE_CHANNEL, fixture.input.queuePubSubChannel, API_V1_LIVE_WS_NOTICE_CHANNEL]
        ) {
            fixture.notifications.resubscribe(channel);
        }
        assert.equal(messages(alice.native, AppTopics.viewResync).length, baseline + 4);
        assert.deepEqual(messages(anonymous, AppTopics.viewResync), []);
        assert.equal(fixture.runtime.wsQBoxServerService.socket.connections.get(alice.connection.id), alice.connection);
    }
    finally {
        await fixture.stop();
        await fixture.stop();
    }
});

// A runtime whose WS server counted in a record of its own would refuse this ACK, since its own record holds no head.
test('real runtime counts a receipt in the record on the shared runtime-state repository', async () => {
    const fixture = await createFixture();
    try {
        const alice = await connectAccount(fixture.runtime, 'alice', fixture.releases);
        const bob = await connectAccount(fixture.runtime, 'bob', fixture.releases);
        const stores = createServerWsQBoxALReceiptRecordStores(fixture.input.wsRuntimeName, new PSqlRuntimeStateRepository(fixture.sql));
        const record = new ALReceiptRecord({ ...stores, nowMs: Date.now });
        const ref = { originPeerId: alice.session.sessionId, msgId: 'composition-receipt' };
        const opened = await record.open({
            ...ref,
            traceId: 'composition-receipt',
            expectedRecipientPeerIds: [bob.session.sessionId],
            neverSentRecipientPeerIds: [],
            snapshotVersion: 1,
            deadlineAtMs: Date.now() + 30_000
        });
        assert.ok(opened.right);
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'composition-receipt-ack', senderId: bob.session.sessionId, ts: Date.now(), traceId: 'composition-receipt' },
            {
                ackedMsgId: ref.msgId,
                fromPeerId: bob.session.sessionId,
                toPeerId: ref.originPeerId,
                originPeerId: ref.originPeerId,
                logicalRecipientPeerId: bob.session.sessionId,
                carrier: 'ws',
                status: 'delivered',
                observedAtEpochMs: Date.now(),
                proof: null
            }
        );

        const accepted = await fixture.runtime.wsQBoxServerService.acceptIncomingMessage(ack, bob.connection.id);

        assert.equal(accepted.left, undefined);
        assert.equal((await record.read(ref)).right?.head.phase, 'complete');
    }
    finally {
        await fixture.stop();
    }
});

// A WS server that built a counter of its own would count this pass where the admin read, which reads the runtime's
// counter, never looks.
test('real runtime counts a receipt whose head expired open in the counter its admin read reports', async () => {
    const fixture = await createFixture();
    try {
        const stores = createServerWsQBoxALReceiptRecordStores(fixture.input.wsRuntimeName, new PSqlRuntimeStateRepository(fixture.sql));
        const record = new ALReceiptRecord({ ...stores, nowMs: Date.now });
        const ref = { originPeerId: 'composition-origin', msgId: 'composition-expired-open' };
        const opened = await record.open({
            ...ref,
            traceId: 'composition-expired-open',
            expectedRecipientPeerIds: ['composition-recipient'],
            neverSentRecipientPeerIds: [],
            snapshotVersion: 1,
            deadlineAtMs: Date.now() + 200
        });
        assert.ok(opened.right);
        // The head is gone before its deadline pass, as a head that expired open with its deadline row is.
        await stores.backend.write(async (transaction) => await transaction.remove(toALReceiptRecordHeadKey(stores.namespace, ref)));

        const deadlineKey = toALReceiptRecordWorkKey(stores.namespace, 'deadline', ref);
        await waitFor('the deadline pass that finds no head', async () => {
            const row = await stores.backend.workQueue.getItem(deadlineKey);
            return row?.status === EntityStatus.COMPLETED ? row : undefined;
        });

        assert.deepEqual(fixture.runtime.almReceiptLosses.getCounts(), {
            droppedCounts: 0,
            expiredOpenReceipts: 1,
            unstoredTerminalReceipts: 0,
            absentEndedHeads: 0,
            abandonedEndedReceipts: 0,
            failedEnds: 0,
            failedOpens: 0,
            failedCounts: 0
        });
    }
    finally {
        await fixture.stop();
    }
});

// A WS server that built counts of its own would count this frame where the admin read, which reads the runtime's
// counts, never looks.
test('real runtime counts a socket frame in the capacity counts its admin read reports', async () => {
    const fixture = await createFixture();
    try {
        const alice = await connectAccount(fixture.runtime, 'alice', fixture.releases);
        const frame = JSON.stringify({
            id: { v: 4, msgId: 'composition-capacity', senderId: alice.session.sessionId, ts: Date.now(), traceId: 'composition-capacity' },
            route: { topicId: 'composition.capacity', resourceId: 'resource', contextId: 'context' },
            payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' }
        });

        await fixture.runtime.wsQBoxServerService.socket.dispatchConnectionMessage(alice.connection, frame);

        const counts = fixture.runtime.almCapacityCounts.getCounts();
        assert.equal('enforced' in counts, false);
        assert.equal(counts.peaks.framesInFlight, 1);
        assert.equal(counts.peaks.bytesInFlight, frame.length);
        assert.equal(counts.held.connections, 1);
    }
    finally {
        await fixture.stop();
    }
});

// A WS server that built a counter of its own would count this lost park where the admin read, which reads the
// runtime's counter, never looks.
test('real runtime counts a lost park in the counter its admin read reports', async () => {
    const fixture = await createFixture();
    // The runtime's inbound stores are its own instances, so its admission writes and its park are lost at their classes.
    const stores = resolveServerWsQBoxALInboundRuntimeStores(fixture.input.wsRuntimeName);
    const admissionStorePrototype: ALInboundAdmissionStore = Object.getPrototypeOf(stores.admissionStore);
    const commitBundle = admissionStorePrototype.commitBundle;
    const enqueueIfAbsent = PSqlQueueBox.prototype.enqueueIfAbsent;
    const alice = await connectAccount(fixture.runtime, 'alice', fixture.releases);
    const message: ALMessage = {
        id: { v: 4, msgId: 'composition-lost-park', ts: Date.now(), senderId: alice.session.sessionId, traceId: 'composition-lost-park' },
        route: { topicId: 'composition.lost-park', resourceId: 'resource', contextId: 'context' },
        payload: { typeId: 'composition.lost-park.v1', contentType: 'application/json', resource: '{}' },
        constraints: { expiresAtMs: Date.now() + 60_000 }
    };
    const parkKey = toALInboundWorkKey(stores.admissionStore.namespace, toALInboundPendingAdmissionId(message));
    const lostWrites = spyOn(admissionStorePrototype, 'commitBundle').mockImplementation(function (this: ALInboundAdmissionStore, bundle) {
        return bundle.observations.msgId === message.id.msgId ? Promise.resolve('conflict') : commitBundle.call(this, bundle);
    });
    const lostPark = spyOn(PSqlQueueBox.prototype, 'enqueueIfAbsent').mockImplementation(function (this: PSqlQueueBox, entry) {
        return entry.key.contextId === parkKey.contextId && entry.key.resourceId === parkKey.resourceId
            ? Promise.reject(new Error('park write failed'))
            : enqueueIfAbsent.call(this, entry);
    });
    try {
        await assert.rejects(fixture.runtime.wsQBoxServerService.acceptIncomingMessage(message, alice.connection.id), /park write failed/);

        assert.equal(fixture.runtime.almParkLosses.getLostParks(), 1);
    }
    finally {
        lostWrites.mockRestore();
        lostPark.mockRestore();
        await fixture.stop();
    }
});

function messages(native: TestWebSocket, topic: string): ALMessage[] {
    return native.sent.map((value) => JSON.parse(value) as ALMessage).filter((message) => message.route.topicId === topic);
}

test('real runtime judges by the configured capacity figures and reports them in its admin read', async () => {
    const wsCapacityLimits: WsQueueBoxServerCapacityLimits = {
        ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
        sender: {
            ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender,
            sendRate: { perSecond: 1, burst: 1 },
            streamSendRate: { perSecond: 1, burst: 1 }
        }
    };
    const fixture = await createFixture(wsCapacityLimits);
    try {
        const alice = await connectAccount(fixture.runtime, 'alice', fixture.releases);
        const toFrame = (msgId: string) =>
            JSON.stringify({
                id: { v: 4, msgId, senderId: alice.session.sessionId, ts: Date.now(), traceId: 'composition-capacity' },
                route: { topicId: 'composition.capacity', resourceId: 'resource', contextId: 'context' },
                payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' }
            });

        // The stream's floor admits the first, the session's shared bucket the second.
        await fixture.runtime.wsQBoxServerService.socket.dispatchConnectionMessage(alice.connection, toFrame('on-floor'));
        await fixture.runtime.wsQBoxServerService.socket.dispatchConnectionMessage(alice.connection, toFrame('on-session'));
        await fixture.runtime.wsQBoxServerService.socket.dispatchConnectionMessage(alice.connection, toFrame('refused'));

        const counts = fixture.runtime.almCapacityCounts.getCounts();
        assert.deepEqual(counts.limits, wsCapacityLimits);
        assert.equal(counts.refused.sendRate, 1);
        assert.deepEqual(counts.refusalNacks, { sent: 1, withheld: 0, unaddressed: 0 });
        const nacks = alice.native.sent
            .map((value) => JSON.parse(value) as ALMessage)
            .filter((message) => message.payload.typeId === AL_CONTROL_NACK_TYPE_ID)
            .map((message) => JSON.parse(message.payload.resource) as { readonly msgId: string; readonly reason: string; });
        assert.deepEqual(nacks.map(({ msgId, reason }) => ({ msgId, reason })), [{ msgId: 'refused', reason: 'overloaded' }]);
    }
    finally {
        await fixture.stop();
    }
});

interface ApiRuntimeFixture {
    readonly runtime: ApiV1Runtime;
    readonly input: CreateApiV1RuntimeInput;
    readonly parties: ReturnType<typeof createApiV1PartyServices>;
    readonly notifications: NotificationPort;
    readonly releases: (() => void)[];
    readonly sql: PSqlSql;
    readonly stop: () => Promise<void>;
}

async function createFixture(wsCapacityLimits = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS): Promise<ApiRuntimeFixture> {
    const database = await createApiV1TestPGliteDatabaseLifecycle();
    const backgroundTasks = createApiV1BackgroundTaskLifecycle({ runtimeStateExpiry: createRuntimeStateExpiryLifecycle() });
    const notifications = new NotificationPort();
    const input = { ...createInput(database.database, backgroundTasks, notifications), wsCapacityLimits };
    const runtime = createApiV1Runtime(input);
    const releases: (() => void)[] = [];
    const parties = createApiV1PartyServices({
        configuration: decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()),
        runtime,
        runtimeStateRepository: new PSqlRuntimeStateRepository(database.database),
        nowEpochMs: Date.now,
        timing: undefined
    });
    runtime.appInbox.start();
    await runtime.readiness;
    runtime.qboxEngine.start();
    let stopped: Promise<void> | undefined;
    const stop = () =>
        stopped ??= (async () => {
            await runtime.wsQBoxServerService.dispose();
            await runtime.qboxEngine.stop();
            await backgroundTasks.stop();
            releases.forEach((release) => release());
            await database.close();
        })();
    return { runtime, input, parties, notifications, releases, sql: database.database, stop };
}

interface ConnectedAccount {
    readonly session: PersistedAuthSession;
    readonly native: TestWebSocket;
    readonly connection: ConnectionContext;
}

async function connectAccount(runtime: ApiV1Runtime, principalId: string, releases: (() => void)[]): Promise<ConnectedAccount> {
    const issued = await runtime.appAuthInboxService.issueSession({
        requestId: `runtime-${principalId}`,
        traceId: `runtime-${principalId}`,
        clientId: principalId,
        username: principalId,
        authority: { kind: 'static-client', clientId: principalId, normalizedUsername: principalId },
        ttlMs: 3600000
    });
    assert.ok(issued.right);
    const session = await runtime.authSessionRepository.findBySessionId(issued.right.sessionId);
    assert.ok(session);
    const generationId = crypto.randomUUID();
    const now = Date.now();
    const input = { ...SCOPE, clientInstanceId: `browser-${principalId}`, connectedAtEpochMs: now, expiresAtEpochMs: now + 60000 };
    const presentedTicket = await putAuthorisedWsTestTicket(runtime.authSessionRepository, { session, generationVersion: 1 });
    const connected = await runtime.appClientInboxService.writeAuthorisedWsClientConnect({
        authSession: session,
        generationId,
        ...presentedTicket,
        holderId: runtime.rtcTopologyDelivery.publisherStreamId,
        input,
        traceId: `connect-${principalId}`
    });
    assert.equal(connected.right?.status, 'ok');
    const native = new TestWebSocket(`ws://${principalId}`);
    native.open();
    const connection = new ConnectionContext({ id: session.sessionId, socket: native, generationId, generationStartedAtEpochMs: now });
    rememberAuthorisedWsConnection(session.sessionId, generationId, {
        connection: toAuthorisedWsClientConnection({ authSession: session, generationId, input }),
        generationVersion: 1
    });
    attachTestWebSocket(runtime.wsQBoxServerService.socket, connection);
    releases.push(() =>
        releaseAuthorisedWsCloseFacts({
            sessionId: session.sessionId,
            generationId,
            generationStartedAtEpochMs: now,
            disconnectedAtEpochMs: Date.now(),
            reason: 'test-cleanup'
        })
    );
    return { session, native, connection };
}

async function writeCorruptPublication(sql: PSqlSql, serviceId: string): Promise<ResourceEntry> {
    const publication = computeViewInvalidationPublication({
        resource: 'party',
        scope: SCOPE,
        principalIds: ['alice'],
        changeId: 'forged-view',
        createdAtEpochMs: Date.now(),
        retentionMs: 60000,
        serviceId,
        traceId: 'forged-view'
    });
    const [proof] = publication.provenance;
    assert.ok(proof?.operation === 'insert');
    const storage = {
        creation: null,
        inserts: [],
        batch: computeRuntimeStateGuardedBatchWrite({
            guard: { operation: 'insert', namespace: proof.namespace, key: proof.key, value: proof.value, expireAtTimestamp: proof.expireAtTimestamp },
            effects: []
        })
    };
    const entry = publication.outbox[0]!.entry;
    const message: ALMessage = JSON.parse(entry.resource);
    const corrupt = {
        ...entry,
        resource: JSON.stringify({
            ...message,
            payload: { ...message.payload, resource: JSON.stringify({ ...JSON.parse(message.payload.resource), principalId: 'bob' }) }
        })
    };
    const outbox = [computeAppOutboxInsert(corrupt)];
    await sql.begin(async (transaction) => {
        await writeRuntimeStateConditionalBatch(transaction, storage);
        await writeAppOutboxInserts(transaction, outbox);
    });
    return corrupt;
}

namespace NotificationPort {
    export interface Listener {
        readonly onMessage: (payload: string) => void | Promise<void>;
        readonly onSubscribed: (() => void) | undefined;
    }
}

/** Exercises production transport callbacks without substituting runtime construction. */
class NotificationPort implements ApiV1DatabaseNotificationPort {
    private readonly listeners = new Map<string, NotificationPort.Listener[]>();
    async notify(channel: string, message: object): Promise<void> {
        for (const listener of this.listeners.get(channel) ?? []) {
            await listener.onMessage(JSON.stringify(message));
        }
    }
    async listen(channel: string, onMessage: (payload: string) => void | Promise<void>, onSubscribed?: () => void): Promise<void> {
        const listeners = this.listeners.get(channel) ?? [];
        listeners.push({ onMessage, onSubscribed });
        this.listeners.set(channel, listeners);
        onSubscribed?.();
    }
    resubscribe(channel: string): void {
        const listeners = this.listeners.get(channel);
        assert.ok(listeners);
        assert.ok(listeners.some((listener) => listener.onSubscribed !== undefined), `Missing subscription readiness for ${channel}`);
        listeners.forEach((listener) => listener.onSubscribed?.());
    }
}

function createInput(
    database: PSqlSql,
    backgroundTasks: CreateApiV1RuntimeInput['backgroundTasks'],
    notification: ApiV1DatabaseNotificationPort
): CreateApiV1RuntimeInput {
    const identity = crypto.randomUUID();
    return {
        database,
        endingReadDatabase: database,
        backgroundTasks,
        serviceId: `api-${identity}`,
        publisherStreamId: crypto.randomUUID(),
        queuePubSubPublisherId: `publisher-${identity}`,
        queuePubSubChannel: 'runtime-test-ws',
        queuePubSubLocalBus: createLocalQueuePubSubBus(),
        wsRuntimeName: `ws-${identity}`,
        authCredentialSecret: 'a'.repeat(32),
        maxConcurrentPasswordDerivations: 1,
        nowEpochMs: Date.now,
        timing: () => {},
        appInboxOptions: { nowEpochMs: Date.now },
        appInboxNewLaneConcurrency: 1,
        appInboxNewLaneHeldRows: 4,
        appInboxFinishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS,
        roomOwnedAppDataBindings: [],
        groupCapacity: { defaultMaxMembers: 10 },
        groupCurrentSnapshotCacheMaxEntries: 512,
        groupFormationRecomputeDebounceMs: 250,
        groupFormationRecomputeMaxWaitMs: 1000,
        databasePubSubMode: 'postgres',
        databaseNotification: notification,
        topologyReplay: { mode: 'disabled', queueWorkers: 'disabled' },
        topologyDelivery: TEST_TOPOLOGY_DELIVERY,
        adminClientIds: ['admin'],
        rtcTopologyOptions: { rttReplanMinimumLayoutAgeMs: 15000 },
        rttRefinementGateConfig: { minIntervalMs: 0, vivaldiDeltaThresholdMs: 0 },
        crdtPolicies: [{ documentType: '*', rollout: 'disabled' }],
        grantedTopics: new WsGrantedTopicSet(),
        wsCapacityLimits: WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
        resilience: { inbox: createApiV1TestQueueResilience(), outbox: createApiV1TestQueueResilience(), appOutbox: createApiV1TestQueueResilience() }
    };
}
const TEST_TOPOLOGY_DELIVERY: CreateApiV1RuntimeInput['topologyDelivery'] = {
    publicationRetentionMs: 86_400_000,
    heartbeatIntervalMs: 10_000,
    leaseDurationMs: 120_000,
    antiEntropyIntervalMs: 1_000,
    pageSize: 100,
    maxPagesPerTurn: 10,
    maxEntriesPerTurn: 1_000,
    compactionIntervalMs: 60_000,
    compactionPageSize: 1_000,
    reconnectBatchWindowMs: 25,
    consumerRetentionMs: 86_400_000
};
