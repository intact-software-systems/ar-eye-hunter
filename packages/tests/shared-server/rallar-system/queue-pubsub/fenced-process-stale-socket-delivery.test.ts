import { describe, expect, it, onTestFinished } from 'vitest';

import { createQueueBoxPubSubOutboxPublisher, installQueueBoxPubSubBridge } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { computeClientStateSyncEntries } from '@shared-server/rallar-system/state-sync/state-sync-entry-computation.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { AuditStamp } from '@shared/api/group-types.ts';
import type { StateSnapshotPage } from '@shared/api/state-snapshot-page.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { stopApiOnRtcTopologyDeliveryHealthFailure } from '../../../../../apps/api-v1/src/runtime/rtc-topology/rtc-topology-delivery-health-shutdown.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';

/**
 * A process frozen past its RTC topology delivery lease still holds a browser's old WebSocket in its connection map,
 * keyed by session id, while the browser has reconnected to another process under a new connect generation. A row
 * the other process commits for that new generation reaches the frozen process through its pub/sub subscription.
 * Its live send resolves the recipient by session id alone and writes the frame to the old socket: the resolver reads
 * only `isOpen` (`resolvePeerRecipients` in create-ws-server-target-resolver.ts), and the live delivery compares a
 * connection's generation only with the generation it read itself before encoding (`writeLiveRecipients` and
 * `readGenerations` in ws-queue-box-server-live-delivery.ts), never with the generation the row names. The shutdown
 * that the lease loss starts stops receiving cluster notices and closes its sockets before it joins the queue workers
 * (`stopApiOnRtcTopologyDeliveryHealthFailure`), so no notice that arrives after the fence writes a frame. The SCRATCH
 * pin in the second `describe` is red by design (found 2026-12-21 while measuring lease fencing for the live-delivery
 * plan): no send compares the row's generation yet.
 */
describe('a fenced process\'s cluster delivery to a session that reconnected elsewhere', () => {
    it('writes no frame to a socket after its lease-loss fence, while the shutdown joins in-flight queue work', async () => {
        const cluster = await createFrozenProcessCluster();
        const staleSocket = cluster.frozen.connect('session-1', 'generation-1-old');
        cluster.surviving.connect('session-1', 'generation-1-new');
        const row = cluster.createSnapshotRow({ sessionId: 'session-1', generationId: 'generation-1-new' });

        const shutdown = await startLeaseLossShutdown(cluster.frozen);
        const framesAtFence = staleSocket.sent.length;

        await cluster.deliverFromSurvivingProcess(row);
        await shutdown.finishJoin();

        expect({
            framesAfterFence: staleSocket.sent.length - framesAtFence,
            staleSocketClosedWith: staleSocket.closedWith
        }).toEqual({
            framesAfterFence: 0,
            staleSocketClosedWith: { code: 1012, reason: 'rtc-topology-delivery-lease-lost' }
        });
    });

    it('delivers the session\'s rows to its replacement connection while the fenced process joins its queue work, whichever process dequeues them', async () => {
        const cluster = await createFrozenProcessCluster();
        const staleSocket = cluster.frozen.connect('session-1', 'generation-1-old');
        const reconnectedSocket = cluster.surviving.connect('session-1', 'generation-1-new');
        const session = { sessionId: 'session-1', generationId: 'generation-1-new' };

        const shutdown = await startLeaseLossShutdown(cluster.frozen);
        const framesAtFence = staleSocket.sent.length;
        // A row the surviving process commits and dequeues itself.
        await cluster.deliverFromSurvivingProcess(cluster.createSnapshotRow(session, 'connect-on-surviving'));
        // A row the frozen process's in-flight AppInbox work commits during the join, which its own WS outbox worker
        // dequeues before the join ends: it publishes the cluster notice before its local send finds no open socket.
        await cluster.deliverFromFrozenProcess(cluster.createSnapshotRow(session, 'committed-during-join'));
        await shutdown.finishJoin();

        expect({
            staleFramesAfterFence: staleSocket.sent.length - framesAtFence,
            reconnectedSocket: reconnectedSocket.sent.map(toNamedGenerations)
        }).toEqual({
            staleFramesAfterFence: 0,
            reconnectedSocket: [['session-1:generation-1-new'], ['session-1:generation-1-new']]
        });
    });

    it('receives no cluster notice after its lease-loss fence: it loads no row and wakes no queue work for one', async () => {
        const cluster = await createFrozenProcessCluster();
        cluster.frozen.connect('session-1', 'generation-1-old');
        cluster.surviving.connect('session-1', 'generation-1-new');

        const shutdown = await startLeaseLossShutdown(cluster.frozen);
        await cluster.deliverFromSurvivingProcess(
            cluster.createSnapshotRow({ sessionId: 'session-1', generationId: 'generation-1-new' })
        );
        await shutdown.finishJoin();

        expect({
            rowsLoadedForNotices: cluster.frozen.rowsLoadedForNotices,
            queueWakes: cluster.frozen.queueWakes
        }).toEqual({ rowsLoadedForNotices: [], queueWakes: [] });
    });
});

describe('SCRATCH a session\'s stale connection on another process', () => {
    it('SCRATCH writes no frame for a newer connect generation to the session\'s older connection, and none to another session', async () => {
        const cluster = await createFrozenProcessCluster();
        // session-1 reconnected to the surviving process; its old generation's socket is still in the frozen map.
        const staleSocket = cluster.frozen.connect('session-1', 'generation-1-old');
        const reconnectedSocket = cluster.surviving.connect('session-1', 'generation-1-new');
        // session-2 is still connected to the frozen process, on the generation its own row names.
        const otherSessionSocket = cluster.frozen.connect('session-2', 'generation-2');

        await cluster.deliverFromSurvivingProcess(
            cluster.createSnapshotRow({ sessionId: 'session-1', generationId: 'generation-1-new' })
        );
        await cluster.deliverFromSurvivingProcess(
            cluster.createSnapshotRow({ sessionId: 'session-2', generationId: 'generation-2' })
        );

        expect({
            staleSocket: staleSocket.sent.map(toNamedGenerations),
            reconnectedSocket: reconnectedSocket.sent.map(toNamedGenerations),
            otherSessionSocket: otherSessionSocket.sent.map(toNamedGenerations)
        }).toEqual({
            staleSocket: [],
            reconnectedSocket: [['session-1:generation-1-new']],
            otherSessionSocket: [['session-2:generation-2']]
        });
    });
});

const SCOPE: StateScope = { applicationId: 'app-1', workspaceId: 'workspace-1' };

interface ClusterProcess {
    readonly socketServer: JsonWebSocketServer;
    /** The outbox keys whose rows the subscription loaded for a received notice. */
    readonly rowsLoadedForNotices: readonly string[];
    /** The queue wakes the subscription announced, each after it requeued a row. */
    readonly queueWakes: readonly string[];
    stopReceivingClusterNotices(): void;
    connect(sessionId: string, generationId: string): TestWebSocket;
}

interface FrozenProcessCluster {
    /** The process that was stopped past its lease and has just resumed. */
    readonly frozen: ClusterProcess;
    /** The process the browser reconnected to while the frozen one was stopped. */
    readonly surviving: ClusterProcess;
    /** The connect's snapshot row; a distinct `commandId` gives the same session a second row. */
    createSnapshotRow(session: SessionGeneration, commandId?: string): ResourceEntry;
    /**
     * The surviving process dequeues its committed row, sends it to its own sockets, and publishes the cluster notice;
     * the frozen process's pub/sub subscription then receives that notice.
     */
    deliverFromSurvivingProcess(row: ResourceEntry): Promise<void>;
    /** The same, with the frozen process's WS outbox worker dequeuing the row and the surviving process receiving. */
    deliverFromFrozenProcess(row: ResourceEntry): Promise<void>;
}

interface SessionGeneration {
    readonly sessionId: string;
    readonly generationId: string;
}

/** Two processes over one shared store, each with its real WS QueueBox service, target resolver and subscription. */
async function createFrozenProcessCluster(): Promise<FrozenProcessCluster> {
    const nowEpochMs = Date.now();
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const frozen = await startClusterProcess('frozen-process', stores);
    const surviving = await startClusterProcess('surviving-process', stores);
    return {
        frozen,
        surviving,
        createSnapshotRow: (session, commandId) => toClientSnapshotRow(session, nowEpochMs, commandId),
        deliverFromSurvivingProcess: async (row) => await deliverAcross(row, { from: surviving, to: frozen }),
        deliverFromFrozenProcess: async (row) => await deliverAcross(row, { from: frozen, to: surviving })
    };

    async function deliverAcross(
        row: ResourceEntry,
        processes: { readonly from: StartedClusterProcess; readonly to: StartedClusterProcess; }
    ): Promise<void> {
        const publishedBefore = processes.from.bridge.published.length;
        await stores.workQueue.enqueue(row);
        await processes.from.engine.runOnce();
        await expect.poll(() => processes.from.bridge.published.length).toBe(publishedBefore + 1);
        await processes.to.bridge.deliver(processes.from.bridge.published.at(-1)!);
    }
}

interface LeaseLossShutdown {
    /** Lets the queue work the shutdown is joining settle, then waits for the shutdown to finish. */
    finishJoin(): Promise<void>;
}

/** Starts the real lease-loss shutdown, whose queue-worker stop is still joining work, and waits past the fence. */
async function startLeaseLossShutdown(process: ClusterProcess): Promise<LeaseLossShutdown> {
    const healthFailure = Promise.withResolvers<never>();
    const inFlightQueueWork = Promise.withResolvers<void>();
    let fenced = false;
    const shutdown = stopApiOnRtcTopologyDeliveryHealthFailure({
        healthFailure: healthFailure.promise,
        onHealthFailure: () => undefined,
        stopReceivingClusterNotices: () => process.stopReceivingClusterNotices(),
        // `InboxOutboxEngine.stop` joins the tasks it has in flight.
        stopQueueWorkers: () => inFlightQueueWork.promise,
        closeWebSockets: () => {
            process.socketServer.stopAcceptingConnections(1012, 'rtc-topology-delivery-lease-lost');
            fenced = true;
        },
        stopBackgroundTasks: () => undefined,
        shutdownHttp: async () => undefined,
        onShutdownStepFailure: () => undefined
    });
    healthFailure.reject(new Error('the lease ran out by the process\'s own clock'));
    await expect.poll(() => fenced).toBe(true);
    return {
        finishJoin: async () => {
            inFlightQueueWork.resolve();
            await shutdown;
        }
    };
}

interface StartedClusterProcess extends ClusterProcess {
    readonly bridge: ClusterBridge;
    readonly engine: InboxOutboxEngine;
}

async function startClusterProcess(
    name: string,
    stores: ReturnType<typeof createDefaultInMemoryALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>>
): Promise<StartedClusterProcess> {
    const socketServer = new JsonWebSocketServer();
    const engine = new InboxOutboxEngine();
    const bridge = new ClusterBridge();
    const publisher = createQueueBoxPubSubOutboxPublisher({ bridge, channel: 'events', publisherId: name });
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher.publish,
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Date.now() + 60_000 }),
        // The proof the connect's AppInbox commit records for its own-session snapshot row (client-snapshot-provenance.test.ts).
        readProducerProvenance: async (message) => ({
            admittedAudience: message.targets?.mode === 'unicast' ? [message.targets.toPeerId] : [],
            recipientScope: SCOPE
        }),
        name,
        socket: socketServer,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: createWsServerTargetResolver(socketServer, { grantedTopics: new WsGrantedTopicSet() })
    });
    const rowsLoadedForNotices: string[] = [];
    const queueWakes: string[] = [];
    await installQueueBoxPubSubBridge({
        publisher,
        wsQBoxServerService: service,
        onValidatedOutboxKeyReceived: (entry) => rowsLoadedForNotices.push(entry.key.resourceId),
        wakeQueueEngine: () => queueWakes.push(name)
    });
    onTestFinished(async () => {
        await Promise.all([service.dispose(), engine.stop()]);
    });
    return {
        socketServer,
        bridge,
        engine,
        rowsLoadedForNotices,
        queueWakes,
        stopReceivingClusterNotices: () => publisher.stopReceiving(),
        connect: (sessionId, generationId) => {
            const socket = new TestWebSocket(`ws://${name}/${sessionId}/${generationId}`);
            socket.open();
            attachTestWebSocket(socketServer, new ConnectionContext({ id: sessionId, socket, generationId }));
            return socket;
        }
    };
}

/** The pub/sub channel as one process sees it: what it published, and its subscriber for the others' notices. */
class ClusterBridge implements QueueBoxPubSubBridge {
    readonly published: QueueBoxPubSubMessage[] = [];
    #subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1] | undefined;

    async publish(_channel: string, message: QueueBoxPubSubMessage): Promise<void> {
        this.published.push(message);
    }

    async subscribe(_channel: string, subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1]): Promise<void> {
        this.#subscriber = subscriber;
    }

    async deliver(message: QueueBoxPubSubMessage): Promise<void> {
        await this.#subscriber?.(message);
    }
}

/** The connect's own `client-state.snapshot` row, unicast to the session it names, as the connect commits it. */
function toClientSnapshotRow(session: SessionGeneration, nowEpochMs: number, commandId?: string): ResourceEntry {
    const snapshot = createClientSnapshot(session, nowEpochMs);
    const [row] = computeClientStateSyncEntries({
        commandId: commandId ?? `connect-${session.sessionId}-${session.generationId}`,
        aggregateRef: snapshot.principal,
        acceptedCausalRevision: snapshot.stateRevision,
        audience: {
            kind: 'principal',
            applicationId: snapshot.principal.applicationId,
            workspaceId: snapshot.principal.workspaceId,
            resourceId: snapshot.principal.principalId
        },
        createdAtEpochMs: nowEpochMs,
        expireAtEpochMs: nowEpochMs + 60_000,
        traceId: 'trace-fenced-process-stale-socket',
        effects: [{ effectKind: 'principal-state', payloadKind: 'snapshot', payload: snapshot }]
    }, 'surviving-process');
    return row!.entry;
}

/** The session generations a written frame's client snapshot names; the row is one snapshot page. */
function toNamedGenerations(frame: string): readonly string[] {
    const page = JSON.parse(decodePersistedALMessage(frame).payload.resource) as StateSnapshotPage;
    const snapshot = JSON.parse(page.chunk) as ClientSnapshot;
    return snapshot.activeSessions.map((session) => `${session.sessionId}:${session.generationId}`);
}

function createClientSnapshot(session: SessionGeneration, nowEpochMs: number): ClientSnapshot {
    const audit: AuditStamp = { atEpochMs: nowEpochMs, actor: { kind: 'service', serviceId: 'test' }, reason: null, traceId: null, requestId: null };
    const principalId = `principal-of-${session.sessionId}`;
    return {
        stateRevision: 2,
        principal: {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId,
            username: principalId,
            displayName: principalId,
            avatarUrl: null,
            authProvider: null,
            externalSubjectId: null,
            status: 'active',
            disabled: null,
            deleted: null,
            roles: [],
            metadata: {},
            snapshotVersion: 2,
            profileVersion: 1,
            presenceVersion: 1,
            created: audit,
            updated: audit,
            lastSeenAtEpochMs: nowEpochMs
        },
        instances: [{
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId,
            clientInstanceId: 'browser',
            platform: 'web',
            deviceLabel: null,
            appVersion: null,
            userAgent: null,
            capabilities: [],
            registered: audit,
            updated: audit,
            status: 'active',
            revoked: null
        }],
        activeSessions: [{
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId,
            clientInstanceId: 'browser',
            sessionId: session.sessionId,
            generationId: session.generationId,
            generationVersion: 1,
            status: 'active',
            disconnectedAtEpochMs: null,
            disconnectReason: null,
            presenceState: 'online',
            transport: 'ws',
            connectionId: session.sessionId,
            authenticatedAtEpochMs: nowEpochMs,
            connectedAtEpochMs: nowEpochMs,
            lastHeartbeatAtEpochMs: nowEpochMs,
            expiresAtEpochMs: nowEpochMs + 60_000
        }],
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: nowEpochMs
    };
}
