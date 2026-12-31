import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { newALBroadcastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { EntityStatus, NEW_AND_RETRY_STATUSES, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';
import { createReceiptOutbox, installClock, type ReceiptClock } from './ws-queue-box-server-receipt-fixture.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const SESSION_ID = 'session';
const MESSAGE_TTL_MS = 24 * 60 * 60 * 1_000;
/** How long a copy waits for a process that can send it. */
const COPY_WAIT_MS = DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS;
/** Longer than the longest single wait of a copy, a thirtieth of its age. */
const LONGEST_RECHECK_MS = 14_000;
const CLOCK_STEP_MS = 2_000;

interface TestServer {
    readonly socket: JsonWebSocketServer;
    readonly engine: InboxOutboxEngine;
    readonly service: WsQueueBoxServerService;
}

describe('a copy planned for a connection that is not open at its send', () => {
    it('ends by itself when the connection ended', async () => {
        const clock = installClock();
        const stores = createSharedStores(clock);
        const server = createServer(stores);
        const socket = openSocket(server);
        closeAtNextEncode(server, () => socket.disconnect(1006, ''));

        await writeUnicastRow(stores, clock);
        await runFor(server, clock, COPY_WAIT_MS + LONGEST_RECHECK_MS);

        expect(await readUnfinishedCopies(stores)).toEqual([]);
        expect((await readCopies(stores)).map((copy) => copy.status)).toEqual([EntityStatus.COMPLETED]);
        expect(socket.sent).toEqual([]);
    });

    it('stays for a holder that comes to it late, after other servers claimed it many times', async () => {
        const clock = installClock();
        const stores = createSharedStores(clock);
        const holder = createServer(stores);
        const other = createServer(stores);
        const socket = openSocket(holder);

        await writeUnicastRow(stores, clock);
        await planCopyAndLeaveIt(holder, stores);
        await runFor(other, clock, COPY_WAIT_MS - LONGEST_RECHECK_MS);
        expect(socket.sent).toEqual([]);
        expect((await readUnfinishedCopies(stores)).map((copy) => copy.dequeueAudit.attempts)).toEqual([0]);
        await runFor(holder, clock, LONGEST_RECHECK_MS);

        expect(socket.sent).toHaveLength(1);
        expect(await readUnfinishedCopies(stores)).toEqual([]);
    });

    it('waits uncharged for an upgrade admitted here, and is sent once its socket opens', async () => {
        const clock = installClock();
        const stores = createSharedStores(clock);
        const server = createServer(stores);
        const ended = openSocket(server);
        closeAtNextEncode(server, () => ended.disconnect(1006, ''));
        server.socket.expectedConnections.expect({
            id: SESSION_ID,
            generationId: 'reconnected',
            expiresAtEpochMs: clock.nowMs + MESSAGE_TTL_MS
        });

        // A room copy names its recipient's session and no connection of it, so the session's next socket takes it.
        await server.service.enqueueOutboxIfAbsent(createRoomBroadcast(clock.nowMs), {
            admittedAudience: [SESSION_ID],
            admittedConnectionGenerationIds: undefined,
            recipientScope: undefined
        });
        await runFor(server, clock, COPY_WAIT_MS + LONGEST_RECHECK_MS);
        expect((await readUnfinishedCopies(stores)).map((copy) => copy.dequeueAudit.attempts)).toEqual([0]);

        const opened = openSocket(server, 'reconnected');
        await runFor(server, clock, LONGEST_RECHECK_MS);

        expect(await readUnfinishedCopies(stores)).toEqual([]);
        expect(opened.sent).toHaveLength(1);
    });
});

/** The stores of servers that share one database. */
function createSharedStores(clock: ReceiptClock): ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage> {
    const nowMs = () => clock.nowMs;
    return createDefaultInMemoryALOutboundRuntimeStores({
        nowMs,
        decodePrepared: decodeWsQueueBoxServerPreparedMessage,
        outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(createReceiptOutbox(clock)), nowMs)
    });
}

/** A server with no cluster publisher, which plans one copy per socket it has open at the dequeue. */
function createServer(stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>): TestServer {
    const socket = new JsonWebSocketServer();
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        name: 'server',
        inboundVolatileStores: undefined,
        socket,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: (peerId) => socket.connections.get(peerId)?.isOpen ? [{ peerId, connectionId: peerId }] : [],
            resolveBroadcastRecipients: () =>
                [...socket.connections.values()].filter((connection) => connection.isOpen)
                    .map(({ id }) => ({ peerId: id, connectionId: id }))
        },
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }),
        readProducerProvenance: async () => ({ admittedAudience: [SESSION_ID], recipientScope: SCOPE })
    });
    onTestFinished(async () => {
        await service.dispose();
        await engine.stop();
    });
    return { socket, engine, service };
}

function openSocket(server: TestServer, generationId = 'generation'): TestWebSocket {
    const socket = new TestWebSocket('ws://session');
    attachTestWebSocket(server.socket, new ConnectionContext({ id: SESSION_ID, generationId, socket }));
    socket.open();
    return socket;
}

/** Closes the socket between the plan of its copy and the send, which encodes the frame first. */
function closeAtNextEncode(server: TestServer, close: () => void): void {
    const encode = server.socket.encode.bind(server.socket);
    vi.spyOn(server.socket, 'encode').mockImplementationOnce((message) => {
        close();
        return encode(message);
    });
}

/** The holder claims the outbox row and plans its copy, then claims nothing. */
async function planCopyAndLeaveIt(
    holder: TestServer,
    stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>
): Promise<void> {
    const reserveEntries = stores.workQueue.reserveEntries.bind(stores.workQueue);
    const reserve = vi.spyOn(stores.workQueue, 'reserveEntries');
    reserve.mockImplementationOnce(reserveEntries).mockResolvedValue(new Map());
    await holder.engine.runOnce();
    await expect.poll(() => readUnfinishedCopies(stores)).toHaveLength(1);
    reserve.mockImplementation(reserveEntries);
}

async function writeUnicastRow(
    stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>,
    clock: ReceiptClock
): Promise<void> {
    await stores.workQueue.enqueue(
        QueueBoxUtilities.toResourceEntryFromMsg(createUnicast(clock.nowMs), EnqueuedType.WS_OUTBOX, Temporal.Now.instant())
    );
}

function createUnicast(nowMs: number): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: nowMs,
        senderId: 'server',
        route: { topicId: 'app.message', resourceId: 'resource', contextId: 'context' },
        toPeerId: SESSION_ID,
        typeId: 'app.message',
        resource: { value: 1 },
        options: { ttlMs: MESSAGE_TTL_MS }
    });
}

function createRoomBroadcast(nowMs: number): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: nowMs,
        senderId: 'server',
        route: { topicId: 'app.message', resourceId: 'resource', contextId: 'context' },
        scope: 'room',
        typeId: 'app.message',
        resource: { value: 1 },
        options: { ttlMs: MESSAGE_TTL_MS, groupRef: { ...SCOPE, groupId: 'room' } }
    });
}

/** Runs the server's queue while `durationMs` pass on the test's clock. */
async function runFor(server: TestServer, clock: ReceiptClock, durationMs: number): Promise<void> {
    const endAtMs = clock.nowMs + durationMs;
    for (; clock.nowMs < endAtMs; clock.nowMs += CLOCK_STEP_MS) {
        await server.engine.runOnce();
        await new Promise((resolve) => setTimeout(resolve, 1));
    }
}

async function readCopies(
    stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>
): Promise<readonly ResourceEntry[]> {
    const keys = (await stores.workQueue.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND');
    const copies = await Promise.all(keys.map((key) => stores.workQueue.getItem(key)));
    return copies.filter((copy) => copy !== undefined);
}

async function readUnfinishedCopies(
    stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>
): Promise<readonly ResourceEntry[]> {
    const unfinished: readonly EntityStatus[] = [...NEW_AND_RETRY_STATUSES, EntityStatus.RESERVED];
    return (await readCopies(stores)).filter((copy) => unfinished.includes(copy.status));
}
