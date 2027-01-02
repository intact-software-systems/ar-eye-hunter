import { createQueueBoxPubSubOutboxPublisher, installQueueBoxPubSubBridge } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { computeClientStateSyncEntries } from '@shared-server/rallar-system/state-sync/state-sync-entry-computation.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundAdmittedConnection } from '@shared/alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ClientInstance, ClientSession, ClientSnapshot } from '@shared/api/client-types.ts';
import type { AuditStamp } from '@shared/api/group-types.ts';
import type { StateSnapshotPage } from '@shared/api/state-snapshot-page.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { expect, it, onTestFinished } from 'vitest';
import { decodeSentALMessage } from '../../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import { createClientSnapshot } from '../state-sync/http/rest-state-snapshot-read-test-fixtures.ts';

const SCOPE: StateScope = { applicationId: 'app-1', workspaceId: 'workspace-1' };

/** One process: its socket map, and the sockets the test opens on it. */
export interface ClusterProcess {
    readonly socketServer: JsonWebSocketServer;
    stopReceivingClusterNotices(): void;
    /** Registers the session's socket; `opens: false` leaves it connecting until the test opens it. */
    connect(connection: TestConnection, options?: { readonly opens: boolean; }): TestWebSocket;
}

export interface FrozenProcessCluster {
    /** The process that was stopped past its lease and has just resumed. */
    readonly frozen: ClusterProcess;
    /** The process the browser reconnected to while the frozen one was stopped. */
    readonly surviving: ClusterProcess;
    /** The connect's snapshot row; a distinct `commandId` gives the same session a second row. */
    createSnapshotRow(session: SessionGeneration, commandId: string): ResourceEntry;
    /** What the row's producer proof names as the connection of each session it admitted; unnamed by default. */
    setAdmittedConnections(row: ResourceEntry, connections: Readonly<Record<string, ALOutboundAdmittedConnection>>): void;
    /**
     * The surviving process dequeues its committed row, sends it to its own sockets, and publishes the cluster notice;
     * the frozen process's pub/sub subscription then receives that notice.
     */
    deliverFromSurvivingProcess(row: ResourceEntry): Promise<void>;
    /** The same, with the frozen process's WS outbox worker dequeuing the row and the surviving process receiving. */
    deliverFromFrozenProcess(row: ResourceEntry): Promise<void>;
}

export interface SessionGeneration {
    readonly sessionId: string;
    readonly generationId: string;
}

export interface TestConnection extends SessionGeneration {
    /** The number its connect gave it; `undefined` for a server that numbers no connection. */
    readonly generationVersion: number | undefined;
}

/** Two processes over one shared store, each with its real WS QueueBox service, target resolver and subscription. */
export async function createFrozenProcessCluster(waitForHeldRecheck?: () => Promise<void>): Promise<FrozenProcessCluster> {
    const nowEpochMs = Date.now();
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const admittedConnections: AdmittedConnectionsByMessage = new Map();
    const frozen = await startClusterProcess('frozen-process', stores, { admittedConnections, publishes: true, waitForHeldRecheck });
    const surviving = await startClusterProcess('surviving-process', stores, { admittedConnections, publishes: true, waitForHeldRecheck });
    return {
        frozen,
        surviving,
        createSnapshotRow: (session, commandId) => toClientSnapshotRow(session, nowEpochMs, commandId),
        setAdmittedConnections: (row, connections) => {
            admittedConnections.set(decodePersistedALMessage(row.resource).id.msgId, connections);
        },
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

/** One process with no cluster publisher, whose dequeue sends to its own sockets itself. */
export interface UnpublishedProcess extends Pick<FrozenProcessCluster, 'createSnapshotRow' | 'setAdmittedConnections'> {
    readonly process: ClusterProcess;
    deliver(row: ResourceEntry): Promise<void>;
}

export async function createUnpublishedProcess(): Promise<UnpublishedProcess> {
    const nowEpochMs = Date.now();
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const admittedConnections: AdmittedConnectionsByMessage = new Map();
    const process = await startClusterProcess('lone-process', stores, { admittedConnections, publishes: false });
    return {
        process,
        createSnapshotRow: (session, commandId) => toClientSnapshotRow(session, nowEpochMs, commandId),
        setAdmittedConnections: (row, connections) => {
            admittedConnections.set(decodePersistedALMessage(row.resource).id.msgId, connections);
        },
        deliver: async (row) => {
            await stores.workQueue.enqueue(row);
            await process.engine.runOnce();
            await new Promise((resolve) => setTimeout(resolve, 30));
        }
    };
}

type AdmittedConnectionsByMessage = Map<string, Readonly<Record<string, ALOutboundAdmittedConnection>>>;

interface StartedClusterProcess extends ClusterProcess {
    readonly bridge: ClusterBridge;
    readonly engine: InboxOutboxEngine;
}

async function startClusterProcess(
    name: string,
    stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>,
    { admittedConnections, publishes, waitForHeldRecheck }: {
        readonly admittedConnections: AdmittedConnectionsByMessage;
        readonly publishes: boolean;
        /** Delays the re-check a held send makes, as its database read does; absent, no re-check is wired. */
        readonly waitForHeldRecheck?: () => Promise<void>;
    }
): Promise<StartedClusterProcess> {
    const socketServer = new JsonWebSocketServer();
    const generationVersions = new WeakMap<ConnectionContext, number | undefined>();
    const engine = new InboxOutboxEngine();
    const bridge = new ClusterBridge();
    const publisher = createQueueBoxPubSubOutboxPublisher({
        bridge,
        channel: 'events',
        publisherId: name,
        ...(waitForHeldRecheck === undefined ? {} : {
            capturedRecipientEligibilityFilters: {
                local: async ({ candidateSessionIds }) => {
                    await waitForHeldRecheck();
                    return candidateSessionIds;
                },
                socket: async ({ candidateSessionIds }) => candidateSessionIds
            }
        })
    });
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publishes ? publisher.publish : undefined,
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: (connection) => {
            const generationVersion = generationVersions.get(connection);
            return {
                scope: SCOPE,
                expiresAtEpochMs: Date.now() + 60_000,
                ...(generationVersion === undefined ? {} : { generationVersion })
            };
        },
        // The audience and scope the connect's commit records for its own-session snapshot row; a test names connections itself.
        readProducerProvenance: async (message) => {
            const connections = admittedConnections.get(message.id.msgId);
            return {
                admittedAudience: message.targets?.mode === 'unicast' ? [message.targets.toPeerId] : [],
                recipientScope: SCOPE,
                ...(connections === undefined ? {} : { admittedConnections: connections })
            };
        },
        name,
        socket: socketServer,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: createWsServerTargetResolver(socketServer, { grantedTopics: new WsGrantedTopicSet() })
    });
    await installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: service });
    onTestFinished(() => service.dispose());
    onTestFinished(() => engine.stop());
    return {
        socketServer,
        bridge,
        engine,
        stopReceivingClusterNotices: publisher.stopReceiving,
        connect: ({ sessionId, generationId, generationVersion }, options) => {
            const socket = new TestWebSocket(`ws://${name}/${sessionId}/${generationId}`);
            if (options?.opens !== false) {
                socket.open();
            }
            const connection = new ConnectionContext({ id: sessionId, socket, generationId });
            generationVersions.set(connection, generationVersion);
            attachTestWebSocket(socketServer, connection);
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
function toClientSnapshotRow(session: SessionGeneration, nowEpochMs: number, commandId: string): ResourceEntry {
    const offline = createClientSnapshot(2);
    const snapshot: ClientSnapshot = {
        ...offline,
        instances: [createBrowserInstance(offline.principal.created)],
        activeSessions: [createActiveSession(session, nowEpochMs)],
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: nowEpochMs
    };
    const [row] = computeClientStateSyncEntries({
        commandId,
        aggregateRef: snapshot.principal,
        acceptedCausalRevision: snapshot.stateRevision,
        audience: { kind: 'principal', ...SCOPE, resourceId: snapshot.principal.principalId },
        createdAtEpochMs: nowEpochMs,
        expireAtEpochMs: nowEpochMs + 60_000,
        traceId: 'trace-fenced-process-stale-socket',
        effects: [{ effectKind: 'principal-state', payloadKind: 'snapshot', payload: snapshot }]
    }, 'surviving-process');
    return row!.entry;
}

/** The session generations a written frame's client snapshot names; the row is one snapshot page. */
export function toNamedGenerations(frame: string): readonly string[] {
    const page = JSON.parse(decodeSentALMessage(frame).payload.resource) as StateSnapshotPage;
    const snapshot = JSON.parse(page.chunk) as ClientSnapshot;
    return snapshot.activeSessions.map((session) => `${session.sessionId}:${session.generationId}`);
}

function createBrowserInstance(audit: AuditStamp): ClientInstance {
    return {
        ...SCOPE,
        principalId: 'alice',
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
    };
}

function createActiveSession(session: SessionGeneration, nowEpochMs: number): ClientSession {
    return {
        ...SCOPE,
        principalId: 'alice',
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
    };
}
