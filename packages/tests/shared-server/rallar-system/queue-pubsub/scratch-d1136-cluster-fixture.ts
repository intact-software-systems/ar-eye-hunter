// SCRATCH (D1136 evidence): never for merge. The two-process fixture of fenced-process-stale-socket-delivery.test.ts,
// with a connection order per socket and a stand-in producer record of each row's target connections.
import { expect, onTestFinished } from 'vitest';

import { createQueueBoxPubSubOutboxPublisher, installQueueBoxPubSubBridge } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsOutboxProducerAuthority } from '@shared/services/ws-queue-box-server/ws-queue-box-server-dequeue-authority.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { scratchConnectionCompare } from '@shared/services/ws-queue-box-server/ws-queue-box-server-recipient-selection.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';

export type ScratchMode = typeof scratchConnectionCompare.mode;
export const SCRATCH_MODES: readonly ScratchMode[] = ['off', 'equality', 'older-than'];

/** Runs the scenario once per compare mode, each on its own fixture, and returns what each mode observed. */
export async function runInEachMode<T>(scenario: (mode: ScratchMode) => Promise<T>): Promise<Record<ScratchMode, T>> {
    const observed: Partial<Record<ScratchMode, T>> = {};
    try {
        for (const mode of SCRATCH_MODES) {
            scratchConnectionCompare.mode = mode;
            scratchConnectionCompare.refused.length = 0;
            observed[mode] = await scenario(mode);
        }
    }
    finally {
        scratchConnectionCompare.mode = 'off';
    }
    return observed as Record<ScratchMode, T>;
}

/** The connection a producer recorded for one session of a row: stand-in for the field D1136 (a) would add. */
export interface NamedConnection {
    readonly generationId: string;
    readonly order: number;
}
export type NamedConnections = Readonly<Record<string, NamedConnection>>;

export interface ScratchProcess {
    readonly socketServer: JsonWebSocketServer;
    readonly engine: InboxOutboxEngine;
    readonly bridge: ScratchBridge;
    /** Registers the socket; `open: false` leaves it CONNECTING so the caller opens it later. */
    connect(sessionId: string, connection: NamedConnection, options?: { readonly open: boolean; }): TestWebSocket;
}

export interface ScratchCluster {
    readonly stores: ReturnType<typeof createDefaultInMemoryALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>>;
    readonly frozen: ScratchProcess;
    readonly surviving: ScratchProcess;
    /** What the row's producer recorded as each target session's connection. */
    nameTargets(row: ResourceEntry, targets: NamedConnections): void;
    /** `from` dequeues the row, sends to its own sockets and publishes; `to` then receives the notice. */
    deliver(row: ResourceEntry, from: ScratchProcess, to: ScratchProcess | undefined): Promise<void>;
    readStatus(row: ResourceEntry): Promise<EntityStatus | undefined>;
}

export interface ScratchClusterOptions {
    readonly scope: StateScope;
    /** The row's real or stand-in producer authority, without the scratch field. */
    readonly readAuthority: (message: ALMessage, entry: ResourceEntry) => Promise<WsOutboxProducerAuthority>;
}

export async function createScratchCluster(options: ScratchClusterOptions): Promise<ScratchCluster> {
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const named = new Map<string, NamedConnections>();
    const start = async (name: string): Promise<ScratchProcess> => await startProcess(name, stores, options, named);
    const frozen = await start('frozen-process');
    const surviving = await start('surviving-process');
    return {
        stores,
        frozen,
        surviving,
        nameTargets: (row, targets) => void named.set(row.key.resourceId, targets),
        deliver: async (row, from, to) => {
            const publishedBefore = from.bridge.published.length;
            await stores.workQueue.enqueue(row);
            await from.engine.runOnce();
            await expect.poll(() => from.bridge.published.length).toBe(publishedBefore + 1);
            await to?.bridge.deliver(from.bridge.published.at(-1)!);
        },
        readStatus: async (row) => (await stores.workQueue.getItem(row.key))?.status
    };
}

async function startProcess(
    name: string,
    stores: ScratchCluster['stores'],
    options: ScratchClusterOptions,
    named: ReadonlyMap<string, NamedConnections>
): Promise<ScratchProcess> {
    const socketServer = new JsonWebSocketServer();
    const engine = new InboxOutboxEngine();
    const bridge = new ScratchBridge();
    const publisher = createQueueBoxPubSubOutboxPublisher({ bridge, channel: 'events', publisherId: name });
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher.publish,
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => ({ scope: options.scope, expiresAtEpochMs: Date.now() + 60_000 }),
        readProducerProvenance: async (message, entry) => {
            const authority = await options.readAuthority(message, entry);
            const targets = named.get(entry.key.resourceId);
            return (targets === undefined ? authority : { ...authority, scratchTargetConnections: targets }) as WsOutboxProducerAuthority;
        },
        name,
        socket: socketServer,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: createWsServerTargetResolver(socketServer, { grantedTopics: new WsGrantedTopicSet() })
    });
    await installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: service, wakeQueueEngine: () => undefined });
    onTestFinished(async () => {
        await Promise.all([service.dispose(), engine.stop()]);
    });
    return {
        socketServer,
        engine,
        bridge,
        connect: (sessionId, connection, connectOptions) => {
            const socket = new TestWebSocket(`ws://${name}/${sessionId}/${connection.generationId}`);
            if (connectOptions?.open !== false) {
                socket.open();
            }
            attachTestWebSocket(
                socketServer,
                new ConnectionContext({
                    id: sessionId,
                    socket,
                    generationId: connection.generationId,
                    generationStartedAtEpochMs: connection.order
                })
            );
            return socket;
        }
    };
}

export class ScratchBridge implements QueueBoxPubSubBridge {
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

/** The stand-in proof of fenced-process-stale-socket-delivery.test.ts: a unicast row admitted to the session it names. */
export function toUnicastAuthority(scope: StateScope): ScratchClusterOptions['readAuthority'] {
    return async (message) => ({
        admittedAudience: message.targets?.mode === 'unicast' ? [message.targets.toPeerId] : [],
        recipientScope: scope
    });
}
