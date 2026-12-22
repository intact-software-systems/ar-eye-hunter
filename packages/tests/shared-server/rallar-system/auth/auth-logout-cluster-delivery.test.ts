import { toPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { createQueueBoxPubSubOutboxPublisher, installQueueBoxPubSubBridge } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import {
    toWsOutboxProvenanceKey,
    WS_OUTBOX_PROVENANCE_NAMESPACE,
    WsOutboxProvenanceReader
} from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsServerLiveSendInputDto } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import {
    createAuthInboxTestRuntime,
    runAuthInboxCommand,
    type AuthInboxTestRuntime
} from './auth-app-inbox-test-runtime.ts';

interface LogoutDeliveryFixture {
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly reader: WsOutboxProvenanceReader;
    readonly engine: InboxOutboxEngine;
    readonly bridge: RecordingBridge;
    readonly remoteBridge: RecordingBridge;
    readonly remoteSocket: JsonWebSocketServer;
    readonly remoteService: WsQueueBoxServerService;
    readonly target: TestWebSocket;
    readonly outsider: TestWebSocket;
}

interface QueueWake {
    readonly committedTransactions: number;
    readonly inTransaction: boolean;
}

interface LogoutFixture extends LogoutDeliveryFixture {
    readonly auth: AuthInboxTestRuntime;
    readonly repository: FakeRuntimeStateRepository;
    readonly failure: { failCommit: boolean; proofSeen: boolean; inTransaction: boolean; };
    readonly session: IssuedAuthSession;
    readonly sessions: AuthSessionRepository;
    /** Every wake of the process's queue since the fixture began, and how it stood to the process's transactions. */
    readonly wakes: QueueWake[];
    readonly logout: () => Promise<ResourceEntry>;
}

const LOGOUT_CLOSE = { code: 1000, reason: 'auth-logout' };
const SITES = [
    { holder: 'the dequeuing process', cluster: false },
    { holder: 'a peer process', cluster: true }
];

describe('auth logout exact-session cluster delivery', () => {
    it.each([false, true])('uses the exact prepared session, and fences then closes local replacement=%s', async (replace) => {
        const fixture = await createFixture(false);
        const entry = await fixture.logout();
        const replacement = new TestWebSocket('ws://replacement');
        replacement.open();
        if (replace) {
            const encode = fixture.remoteSocket.encode.bind(fixture.remoteSocket);
            vi.spyOn(fixture.remoteSocket, 'encode').mockImplementation((message) => {
                attachTestWebSocket(fixture.remoteSocket, new ConnectionContext({ id: fixture.session.sessionId, socket: replacement }));
                return encode(message);
            });
        }
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.status).toBe('COMPLETED');
        expect(await fixture.stores.admissionStore.hasSentMessageAdmission(decodePersistedALMessage(entry.resource).id.msgId)).toBe(true);
        expect(fixture.target.sent).toHaveLength(replace ? 0 : 1);
        expect(replacement.sent).toEqual([]);
        expect(fixture.outsider.sent).toEqual([]);
        expect(fixture.target.closedWith).toEqual(replace ? CONNECTION_REPLACED_CLOSE : LOGOUT_CLOSE);
        expect(replacement.closedWith).toEqual(replace ? LOGOUT_CLOSE : undefined);
        expect(fixture.outsider.closedWith).toBeUndefined();
    });
    it('delivers the committed invalidation from A to only its session on B', async () => {
        const fixture = await createFixture();
        const entry = await fixture.logout();
        expect(await fixture.reader.readProducerProvenance(decodePersistedALMessage(entry.resource), entry)).toMatchObject({
            sessionInvalidation: { sessionId: fixture.session.sessionId }
        });
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(() => fixture.bridge.published.length).toBe(1);
        await fixture.remoteBridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'A', entry, droppedSessionIds: undefined }));
        expect(fixture.target.sent).toHaveLength(1);
        expect(fixture.outsider.sent).toEqual([]);
        expect(fixture.target.closedWith).toEqual(LOGOUT_CLOSE);
        expect(fixture.outsider.closedWith).toBeUndefined();
        expect(await fixture.sessions.findBySessionId(fixture.session.sessionId)).toBeUndefined();
        for (const result of fixture.auth.results.allEntries()) {
            expect(result.audit.date.toString()).toBe(result.audit.createdTs.toPlainTime().toString());
        }
    });

    it('fences the frame from a replacement generation with the same session ID during native encoding, and closes it', async () => {
        const fixture = await createFixture();
        const entry = await fixture.logout();
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(() => fixture.bridge.published.length).toBe(1);
        const replacement = new TestWebSocket('ws://replacement');
        replacement.open();
        const encode = fixture.remoteSocket.encode.bind(fixture.remoteSocket);
        vi.spyOn(fixture.remoteSocket, 'encode').mockImplementation((message) => {
            attachTestWebSocket(fixture.remoteSocket, new ConnectionContext({ id: fixture.session.sessionId, socket: replacement }));
            return encode(message);
        });
        await fixture.remoteBridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'A', entry, droppedSessionIds: undefined }));
        expect(fixture.target.sent).toEqual([]);
        expect(replacement.sent).toEqual([]);
        expect(fixture.outsider.sent).toEqual([]);
        expect(fixture.target.closedWith).toEqual(CONNECTION_REPLACED_CLOSE);
        expect(replacement.closedWith).toEqual(LOGOUT_CLOSE);
        expect(fixture.outsider.closedWith).toBeUndefined();
    });

    it.each(SITES)('closes the session socket on $holder when the socket refuses the frame', async ({ cluster }) => {
        const fixture = await createFixture(cluster);
        const entry = await fixture.logout();
        Object.assign(fixture.target, { acceptsOutbound: () => false });
        await deliverLogoutRow(fixture, entry, cluster);
        expect(fixture.target.sent).toEqual([]);
        expect(fixture.target.closedWith).toEqual(LOGOUT_CLOSE);
        expect(fixture.outsider.closedWith).toBeUndefined();
    });

    it.each(SITES)('closes the session socket on $holder when the socket drops the frame', async ({ cluster }) => {
        const fixture = await createFixture(cluster);
        const entry = await fixture.logout();
        const send = vi.spyOn(fixture.target, 'send').mockReturnValue(0);
        await deliverLogoutRow(fixture, entry, cluster);
        expect(send).toHaveBeenCalledTimes(1);
        expect(fixture.target.closedWith).toEqual(LOGOUT_CLOSE);
        expect(fixture.outsider.closedWith).toBeUndefined();
    });

    it('writes no frame on a peer process to a socket already closing, and does not close it again', async () => {
        const fixture = await createFixture();
        const entry = await fixture.logout();
        fixture.target.readyState = TestWebSocket.CLOSING;
        await deliverLogoutRow(fixture, entry, true);
        expect(fixture.target.sent).toEqual([]);
        expect(fixture.target.closedWith).toBeUndefined();
    });

    it('ends the row at its first attempt when the session socket closed between planning and the send', async () => {
        const fixture = await createFixture(false);
        const entry = await fixture.logout();
        const encode = fixture.remoteSocket.encode.bind(fixture.remoteSocket);
        vi.spyOn(fixture.remoteSocket, 'encode').mockImplementation((message) => {
            fixture.target.readyState = TestWebSocket.CLOSED;
            return encode(message);
        });
        await deliverLogoutRow(fixture, entry, false);
        // The row fans out into one send per socket; a send that waits for its socket is stored as a retry.
        const keys = (await fixture.stores.workQueue.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND');
        const sends = await Promise.all(keys.map(async (key) => await fixture.stores.workQueue.getItem(key)));
        expect(sends.map((send) => [send?.status, send?.dequeueAudit.attempts])).toEqual([[EntityStatus.COMPLETED, 1]]);
        expect(fixture.target.sent).toEqual([]);
        expect(fixture.target.closedWith).toBeUndefined();
    });

    it('closes the socket of a session that opens after the first attempt at its logout row', async () => {
        const fixture = await createFixture(false);
        const entry = await fixture.logout();
        fixture.target.disconnect(1001, 'client-left');
        fixture.remoteSocket.expectedConnections.expect({
            id: fixture.session.sessionId,
            generationId: 'late-generation',
            expiresAtEpochMs: Date.now() + 30_000
        });
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.dequeueAudit.attempts).toBeGreaterThan(0);
        const late = new TestWebSocket('ws://late');
        attachTestWebSocket(fixture.remoteSocket, new ConnectionContext({ id: fixture.session.sessionId, socket: late, generationId: 'late-generation' }));
        late.open();
        await expect.poll(() => late.closedWith).toEqual(LOGOUT_CLOSE);
        expect(late.sent).toHaveLength(1);
        expect(fixture.outsider.closedWith).toBeUndefined();
    });

    it('leaves another session of the same account open', async () => {
        const fixture = await createFixture();
        const entry = await fixture.logout();
        const other = await issueSession(fixture.auth, fixture.repository, { requestId: 'issue-other', minimumEntries: 3 });
        expect(other).toMatchObject({ clientId: fixture.session.clientId, username: fixture.session.username });
        expect(other.sessionId).not.toBe(fixture.session.sessionId);
        const otherSocket = addSocket(fixture.remoteSocket, other.sessionId);
        await deliverLogoutRow(fixture, entry, true);
        expect(fixture.target.closedWith).toEqual(LOGOUT_CLOSE);
        expect(otherSocket.sent).toEqual([]);
        expect(otherSocket.closedWith).toBeUndefined();
    });

    it('writes no frame and closes nothing for an invalidation that expired', async () => {
        // The services read the clock they were constructed with, so the spy precedes the fixture.
        const now = vi.spyOn(Date, 'now');
        const fixture = await createFixture();
        const send = await readLogoutLiveSend(fixture);
        now.mockReturnValue(fixture.session.expiresAtEpochMs);
        expect(fixture.remoteService.sendToTargetsWithResult(send).status).toBe('expired');
        expect(fixture.target.sent).toEqual([]);
        expect(fixture.target.closedWith).toBeUndefined();
    });

    it('writes no frame and closes nothing for a logout row that differs from its invalidation', async () => {
        const fixture = await createFixture();
        const send = await readLogoutLiveSend(fixture);
        const forged = {
            ...send.message,
            payload: { ...send.message.payload, resource: send.message.payload.resource.replace('auth-logout', 'forged-logout') }
        };
        expect(forged.payload.resource).not.toBe(send.message.payload.resource);
        expect(fixture.remoteService.sendToTargetsWithResult({ ...send, message: forged }).status).toBe('no-recipients');
        expect(fixture.target.sent).toEqual([]);
        expect(fixture.target.closedWith).toBeUndefined();
        expect(fixture.remoteService.sendToTargetsWithResult(send).status).toBe('sent-live');
        expect(fixture.target.closedWith).toEqual(LOGOUT_CLOSE);
    });

    it('replays auth completion without another notice and delivers captured authority after producer proof removal', async () => {
        const fixture = await createFixture();
        const entry = await fixture.logout();
        expect(await fixture.auth.service.logoutSession({ requestId: 'logout', traceId: 'trace-auth-test', session: fixture.session })).toMatchObject({
            right: { loggedOut: true }
        });
        expect([...fixture.auth.database.outboxEntries.values()]).toHaveLength(1);
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(() => fixture.bridge.published.length).toBe(1);
        await fixture.repository.deleteByKey(WS_OUTBOX_PROVENANCE_NAMESPACE, toWsOutboxProvenanceKey(entry.key));
        await fixture.remoteBridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'A', entry, droppedSessionIds: undefined }));
        expect(fixture.target.sent).toHaveLength(1);
        expect(fixture.outsider.sent).toEqual([]);
        expect(fixture.target.closedWith).toEqual(LOGOUT_CLOSE);
    });

    it('wakes its queue once a logout committed the row, which its outbound worker would else find seconds later', async () => {
        const fixture = await createFixture();
        // A login stores no outbound row, so only its enqueue woke the queue.
        const loginEnqueued = { committedTransactions: 0, inTransaction: false };
        expect(fixture.wakes).toEqual([loginEnqueued]);
        await fixture.logout();
        const logoutEnqueued = { committedTransactions: 1, inTransaction: false };
        const logoutCommitted = { committedTransactions: 2, inTransaction: false };
        expect(fixture.wakes).toEqual([loginEnqueued, logoutEnqueued, logoutCommitted]);
    });

    it('rolls back the session deletion, exact row and proof when commit fails', async () => {
        const fixture = await createFixture();
        fixture.failure.failCommit = true;
        const result = await runAuthInboxCommand({
            ...fixture.auth,
            minimumEntries: 2,
            pending: fixture.auth.service.logoutSession({ requestId: 'logout', traceId: 'trace-auth-test', session: fixture.session })
        });
        expect(result.left).toBeDefined();
        expect(fixture.failure.proofSeen).toBe(true);
        expect(await fixture.sessions.findBySessionId(fixture.session.sessionId)).toBeDefined();
        expect([...fixture.auth.database.outboxEntries.values()]).toEqual([]);
        expect(await fixture.repository.findAllEntries(WS_OUTBOX_PROVENANCE_NAMESPACE)).toEqual([]);
        expect(fixture.wakes).toHaveLength(2);
    });

    it('computes the proof before the write transaction and refuses a proof collision atomically', async () => {
        const fixture = await createFixture();
        const digest = crypto.subtle.digest.bind(crypto.subtle);
        const writesDuringHash: boolean[] = [];
        vi.spyOn(crypto.subtle, 'digest').mockImplementation((algorithm, data) => {
            writesDuringHash.push(fixture.failure.inTransaction);
            return digest(algorithm, data);
        });
        const key = `v1:${JSON.stringify(['auth.session.logout', 'logout', fixture.session.sessionId])}`;
        await fixture.repository.upsert({
            namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
            key,
            value: 'occupied-proof',
            expireAtTimestamp: fixture.session.expiresAtEpochMs
        });
        const result = await runAuthInboxCommand({
            ...fixture.auth,
            minimumEntries: 2,
            pending: fixture.auth.service.logoutSession({ requestId: 'logout', traceId: 'trace-auth-test', session: fixture.session })
        });
        expect(result.left).toBeDefined();
        expect(writesDuringHash.length).toBeGreaterThan(0);
        expect(writesDuringHash.every((inTransaction) => !inTransaction)).toBe(true);
        expect(await fixture.sessions.findBySessionId(fixture.session.sessionId)).toBeDefined();
        expect([...fixture.auth.database.outboxEntries.values()]).toEqual([]);
        expect((await fixture.repository.findEntry(WS_OUTBOX_PROVENANCE_NAMESPACE, key))?.value).toBe('occupied-proof');
    });

    it.each(['unproven', 'altered-payload'] as const)('refuses %s raw logout-shaped rows', async (kind) => {
        const fixture = await createFixture();
        const entry = await fixture.logout();
        if (kind === 'unproven') {
            await fixture.repository.deleteByKey(WS_OUTBOX_PROVENANCE_NAMESPACE, toWsOutboxProvenanceKey(entry.key));
        }
        const forged = kind === 'altered-payload'
            ? { ...entry, resource: entry.resource.replace('auth-logout\\"', 'forged-logout\\"') }
            : entry;
        if (kind === 'altered-payload') {
            expect(forged.resource).not.toBe(entry.resource);
        }
        await fixture.stores.workQueue.enqueue(forged);
        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.status).toBe('NON_RETRYABLE');
        expect(fixture.bridge.published).toEqual([]);
        expect(fixture.target.sent).toEqual([]);
        expect(fixture.target.closedWith).toBeUndefined();
    });
});

/**
 * Hands the committed logout row to the process that holds the session socket. The dequeuing process then runs its
 * queue for a second, in which a send that retries or waits for readiness would run again; a peer gets the bridge's
 * one notice from A.
 */
async function deliverLogoutRow(fixture: LogoutDeliveryFixture, entry: ResourceEntry, cluster: boolean): Promise<void> {
    await fixture.stores.workQueue.enqueue(entry);
    await fixture.engine.runOnce();
    if (cluster) {
        await expect.poll(() => fixture.bridge.published.length).toBe(1);
        await fixture.remoteBridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'A', entry, droppedSessionIds: undefined }));
        return;
    }
    for (let pass = 0; pass < 10; pass += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        await fixture.engine.runOnce();
    }
}

/** The live send a process makes for the committed logout row, with the authority its producer proved. */
async function readLogoutLiveSend(fixture: LogoutFixture): Promise<WsServerLiveSendInputDto> {
    const entry = await fixture.logout();
    const message = decodePersistedALMessage(entry.resource);
    const provenance = await fixture.reader.readProducerProvenance(message, entry);
    if (provenance?.sessionInvalidation === undefined) {
        throw new Error('Logout row carries no proven session invalidation');
    }
    return { message, sessionInvalidation: provenance.sessionInvalidation, sentPositions: null };
}

async function createFixture(cluster = true): Promise<LogoutFixture> {
    const repository = new FakeRuntimeStateRepository();
    const failure = { failCommit: false, proofSeen: false, inTransaction: false };
    const wakes: QueueWake[] = [];
    let committedTransactions = 0;
    const auth = createAuthInboxTestRuntime({
        runtimeRepository: repository,
        serviceId: 'A',
        wakeOwningQueue: () => wakes.push({ committedTransactions, inTransaction: failure.inTransaction }),
        credentialSecret: 'logout-proof-secret-0123456789abcdef',
        databaseOptions: {
            withTransaction: async (write) => {
                failure.inTransaction = true;
                try {
                    const written = await write();
                    committedTransactions += 1;
                    return written;
                }
                finally {
                    failure.inTransaction = false;
                }
            },
            onStage: async (stage) => {
                if (failure.failCommit && stage === 'transaction-commit-return') {
                    failure.failCommit = false;
                    failure.proofSeen = (await repository.findAllEntries(WS_OUTBOX_PROVENANCE_NAMESPACE)).length === 1;
                    throw new NonRetryableException('Injected commit failure');
                }
            }
        }
    });
    const session = await issueSession(auth, repository, { requestId: 'issue', minimumEntries: 1 });
    const delivery = await createCluster(repository, session.sessionId, cluster);
    return {
        ...delivery,
        auth,
        repository,
        failure,
        wakes,
        session,
        sessions: new AuthSessionRepository(repository),
        logout: async (): Promise<ResourceEntry> => {
            const result = await runAuthInboxCommand({
                ...auth,
                minimumEntries: 2,
                pending: auth.service.logoutSession({ requestId: 'logout', traceId: 'trace-auth-test', session })
            });
            expect(result.left).toBeUndefined();
            const entries = [...auth.database.outboxEntries.values()];
            expect(entries).toHaveLength(1);
            return entries[0]!;
        }
    };
}

async function issueSession(
    auth: AuthInboxTestRuntime,
    repository: FakeRuntimeStateRepository,
    { requestId, minimumEntries }: { readonly requestId: string; readonly minimumEntries: number; }
): Promise<IssuedAuthSession> {
    const issued = await runAuthInboxCommand({
        ...auth,
        minimumEntries,
        pending: auth.service.issueSession({
            requestId,
            traceId: 'trace-auth-test',
            clientId: 'client',
            username: 'alice',
            authority: { kind: 'static-client', clientId: 'client', normalizedUsername: 'alice' },
            ttlMs: 60_000
        })
    });
    if (!issued.right) {
        throw new Error('Session issuance failed');
    }
    const persisted = await new AuthSessionRepository(repository).findBySessionId(issued.right.sessionId);
    if (!persisted) {
        throw new Error('Issued session missing');
    }
    return { ...issued.right, issuedAtEpochMs: persisted.issuedAtEpochMs };
}

async function createCluster(repository: FakeRuntimeStateRepository, sessionId: string, cluster: boolean): Promise<LogoutDeliveryFixture> {
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const reader = new WsOutboxProvenanceReader({ repository, nowMs: Date.now, readPrincipalSessionIds: async () => [] });
    const engine = new InboxOutboxEngine();
    const remoteEngine = new InboxOutboxEngine();
    const remoteSocket = new JsonWebSocketServer();
    const target = addSocket(remoteSocket, sessionId);
    const outsider = addSocket(remoteSocket, 'outsider');
    const bridge = new RecordingBridge();
    const remoteBridge = new RecordingBridge();
    const publisher = cluster ? createQueueBoxPubSubOutboxPublisher({ bridge, channel: 'events', publisherId: 'A' }) : undefined;
    const remotePublisher = cluster ? createQueueBoxPubSubOutboxPublisher({ bridge: remoteBridge, channel: 'events', publisherId: 'B' }) : undefined;
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher?.publish,
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        name: 'A',
        socket: cluster ? new JsonWebSocketServer() : remoteSocket,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: { requiresFrozenAudience: () => false, resolvePeerRecipients: () => [{ peerId: sessionId, connectionId: 'outsider' }] },
        readProducerProvenance: (message, entry) => reader.readProducerProvenance(message, entry)
    });
    const remoteService = createDefaultWsQueueBoxServerService({
        clusterPublisher: remotePublisher?.publish,
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        name: 'B',
        socket: remoteSocket,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: remoteEngine,
        readProducerProvenance: (message, entry) => reader.readProducerProvenance(message, entry)
    });
    if (publisher !== undefined && remotePublisher !== undefined) {
        await installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: service });
        await installQueueBoxPubSubBridge({ publisher: remotePublisher, wsQBoxServerService: remoteService });
    }
    onTestFinished(async () => {
        const cleanup = await Promise.allSettled([service.dispose(), remoteService.dispose(), engine.stop(), remoteEngine.stop()]);
        vi.restoreAllMocks();
        const failure = cleanup.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
    return { stores, reader, engine, bridge, remoteBridge, remoteSocket, remoteService, target, outsider };
}

function addSocket(server: JsonWebSocketServer, id: string): TestWebSocket {
    const socket = new TestWebSocket(`ws://${id}`);
    socket.open();
    attachTestWebSocket(server, new ConnectionContext({ id, socket }));
    return socket;
}

class RecordingBridge implements QueueBoxPubSubBridge {
    readonly published: QueueBoxPubSubMessage[] = [];
    subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1] | undefined;
    async publish(_channel: string, message: QueueBoxPubSubMessage): Promise<void> {
        this.published.push(message);
    }
    async subscribe(_channel: string, subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1]): Promise<void> {
        this.subscriber = subscriber;
    }
}
