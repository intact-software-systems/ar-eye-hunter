import { InMemoryRallarCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/in-memory-crdt-log-repository.ts';
import { installRallarCrdtWsTopics } from '@shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts';
import { RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES } from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import type { RallarCrdtMessageTransport } from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import type { RallarCrdtDocument } from '@shared-web/browser/crdt/rallar-crdt-contracts.ts';
import { createRallarCrdtFacade } from '@shared-web/browser/rallar-crdt.ts';
import { createRallarDataFacade, type RallarDataScope } from '@shared-web/browser/rallar-data.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import {
    createRallarCrdtCompactedSnapshot,
    RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID,
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    rallarCrdtBatch,
    type RallarCrdtCatchUpResponseEnvelope,
    type RallarCrdtDocumentRef,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { UNCONNECTED_PAGE_LIMITS } from '../../../../shared-web/crdt/rallar-crdt-test-runtime.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';

const ROOM_REF = { applicationId: 'rallar-test', workspaceId: 'main', groupId: 'room-1' };
const SCOPE = { applicationId: ROOM_REF.applicationId, workspaceId: ROOM_REF.workspaceId };
const DOCUMENT_REF: RallarCrdtDocumentRef = {
    ...SCOPE,
    scope: 'room',
    documentType: 'checklist',
    documentId: ROOM_REF.groupId,
    roomRef: ROOM_REF
};
const PAGE_SESSION_ID = 'late-page';

type Board = Readonly<Record<string, string>>;

/** One durable catch-up answer as the server wrote it to the page's socket. */
interface SentCatchUpAnswer {
    readonly payloadBytes: number;
    readonly envelopeBytes: number;
    readonly response: RallarCrdtCatchUpResponseEnvelope;
}

interface LatePage {
    readonly document: RallarCrdtDocument<Board>;
    readonly answers: readonly SentCatchUpAnswer[];
}

/**
 * A page that joins late reads the whole stored document over WS, whatever its size. The server's topic, router and
 * socket service are the real ones over an in-memory log, and so are the page's CRDT document and its socket service,
 * whose decoder drops an answer over the message limits; only the two native sockets are doubles, wired to each other.
 */
describe('durable catch-up over WS of a document past the message limits', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it('brings a late page every update of a document whose updates together pass the payload limit', async () => {
        const board = toBoard(40, () => 'x'.repeat(12_000));

        const page = await openLatePage(await createStoredLog(board));

        await expectBoard(page, board);
        expectAnswersWithinLimits(page);
    });

    it('brings a late page updates close to the largest size the server takes', async () => {
        const board = toBoard(9, () => 'x'.repeat(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES - 700));

        const page = await openLatePage(await createStoredLog(board));

        await expectBoard(page, board);
        expectAnswersWithinLimits(page);
    });

    it('brings a late page updates whose text is only quotes', async () => {
        const board = toBoard(20, () => '"'.repeat(7_400));

        const page = await openLatePage(await createStoredLog(board));

        await expectBoard(page, board);
        expectAnswersWithinLimits(page);
    });

    it('sends a document that fills the payload limit exactly in one answer', async () => {
        const board = await toBoardAnsweredIn(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes);

        const page = await openLatePage(await createStoredLog(board));

        await expectBoard(page, board);
        expect(page.answers.map((answer) => answer.payloadBytes)).toEqual([AL_MESSAGE_RESOURCE_LIMITS.payloadBytes]);
    });

    it('leaves the update that passes the payload limit by a byte to the next answer', async () => {
        const board = await toBoardAnsweredIn(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes + 1);

        const page = await openLatePage(await createStoredLog(board));

        await expectBoard(page, board);
        expect(page.answers.map((answer) => answer.response.page.records.length)).toEqual([4, 1]);
    });

    it('brings a late page more small updates than one request asks for', async () => {
        const board = toBoard(250, (index) => `${index}`);

        const page = await openLatePage(await createStoredLog(board));

        await expectBoard(page, board);
        expectAnswersWithinLimits(page);
    });

    it('warns when an answer is over the message limits', async () => {
        const warnings: string[] = [];
        const warn = vi.spyOn(console, 'warn').mockImplementation((text) => void warnings.push(String(text)));
        onTestFinished(() => warn.mockRestore());
        const board = { large: 'x'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes), after: 'small' };

        const page = await openLatePage(await createStoredLog(board));

        await vi.waitFor(() => expect(page.answers).toHaveLength(1), { timeout: 3_000 });
        expect(page.answers[0]?.response.page).toMatchObject({ records: [{ update: { updateId: 'update-1' } }], lastSequence: 1, hasMore: true });
        expect(page.document.read()).toEqual({});
        expect(warnings).toEqual([expect.stringMatching(/^CRDT catch-up answer over the message limits: update 1 of crdt:v1:/)]);
    });

    it.each([
        { snapshot: 'that fits beside updates', parts: 2, sentWithSnapshot: true },
        { snapshot: 'over the payload limit by itself', parts: 8, sentWithSnapshot: false }
    ])('brings a late page every update of a document with a stored snapshot $snapshot', async ({ parts, sentWithSnapshot }) => {
        const board = toBoard(parts, () => 'x'.repeat(12_000));
        const log = await createStoredLog(board);
        const { records } = await log.listAfter({ document: DOCUMENT_REF });
        await log.writeSnapshot({
            snapshot: createRallarCrdtCompactedSnapshot({ document: DOCUMENT_REF, records, reason: 'operator' }),
            appendSequence: parts
        });
        await log.append(toStoredUpdate(parts + 1, 'after', 'snapshot'));

        const page = await openLatePage(log);

        await expectBoard(page, { ...board, after: 'snapshot' });
        expectAnswersWithinLimits(page);
        expect(page.answers.some((answer) => answer.response.snapshot !== undefined)).toBe(sentWithSnapshot);
    });
});

async function expectBoard(page: LatePage, board: Board): Promise<void> {
    await vi.waitFor(() => expect(Object.keys(page.document.read())).toHaveLength(Object.keys(board).length), { timeout: 3_000 });
    expect(page.document.read()).toEqual(board);
    expect(page.document.health()).toMatchObject({ dependencyBlockedUpdateCount: 0 });
}

function expectAnswersWithinLimits(page: LatePage): void {
    expect(Math.max(...page.answers.map((answer) => answer.payloadBytes))).toBeLessThanOrEqual(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes);
    expect(Math.max(...page.answers.map((answer) => answer.envelopeBytes))).toBeLessThanOrEqual(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes);
}

function toBoard(parts: number, toValue: (index: number) => string): Board {
    return Object.fromEntries(Array.from({ length: parts }, (_, index) => [`part-${index}`, toValue(index)]));
}

/** Five parts which one answer to a page that asks from the start would carry in exactly `payloadBytes`. */
async function toBoardAnsweredIn(payloadBytes: number): Promise<Board> {
    const parts = toBoard(4, () => 'x'.repeat(13_000));
    const response: RallarCrdtCatchUpResponseEnvelope = {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        requestId: crypto.randomUUID(),
        document: DOCUMENT_REF,
        createdAtEpochMs: Date.now(),
        page: await (await createStoredLog({ ...parts, last: '' })).listAfter({ document: DOCUMENT_REF })
    };
    return { ...parts, last: 'x'.repeat(payloadBytes - computeUtf8ByteLength(JSON.stringify(response))) };
}

async function createStoredLog(board: Board): Promise<InMemoryRallarCrdtLogRepository> {
    const log = new InMemoryRallarCrdtLogRepository({ now: () => 2_000, serverId: 'server-1' });
    for (const [index, [key, value]] of Object.entries(board).entries()) {
        const appended = await log.append(toStoredUpdate(index + 1, key, value));
        expect(appended.status).toBe('accepted');
    }
    return log;
}

function toStoredUpdate(lamport: number, key: string, value: string) {
    const update: RallarCrdtUpdateEnvelope = {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document: DOCUMENT_REF,
        updateId: `update-${lamport}`,
        replicaId: 'replica-early',
        lamport,
        parents: lamport === 1 ? [] : [`update-${lamport - 1}`],
        schemaVersion: 1,
        operationVersion: RALLAR_CRDT_OPERATION_VERSION,
        createdAtEpochMs: 1_000,
        payload: rallarCrdtBatch([{ kind: 'map.set', path: [], key, value }])
    };
    return {
        update,
        trusted: {
            actorId: 'early-page',
            principalId: 'early-principal',
            sessionId: 'early-page',
            serverId: 'server-1',
            authorizationScope: 'room'
        }
    } as const;
}

async function openLatePage(log: InMemoryRallarCrdtLogRepository): Promise<LatePage> {
    const answers: SentCatchUpAnswer[] = [];
    const nativeServerSocket = new TestWebSocket('ws://server-end');
    nativeServerSocket.open();
    startServer(log, nativeServerSocket);
    const socket = await connectSocketClient();
    const nativePageSocket = TestWebSocket.instances.at(-1)!;
    vi.spyOn(nativePageSocket, 'send').mockImplementation((frame) => {
        nativeServerSocket.receive(frame as string);
        return (frame as string).length;
    });
    vi.spyOn(nativeServerSocket, 'send').mockImplementation((frame) => {
        answers.push(...toCatchUpAnswers(frame as string));
        nativePageSocket.receive(frame as string);
        return (frame as string).length;
    });

    const document = await createRallarCrdtFacade({
        data: createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: (scope: RallarDataScope) => String(scope) }),
        ...UNCONNECTED_PAGE_LIMITS,
        readTransport: () => createPageTransport(socket)
    }).open<Board>('room-checklist', {
        ...SCOPE,
        documentType: DOCUMENT_REF.documentType,
        documentId: DOCUMENT_REF.documentId,
        scope: { kind: 'room', roomRef: ROOM_REF },
        initialValue: {},
        persist: false,
        tabSync: false,
        transport: 'ws'
    });
    onTestFinished(() => document.close());
    return { document, answers };
}

function startServer(log: InMemoryRallarCrdtLogRepository, nativeSocket: TestWebSocket): void {
    const socket = new JsonWebSocketServer();
    attachTestWebSocket(socket, new ConnectionContext({ id: PAGE_SESSION_ID, socket: nativeSocket }));
    const recipients = [{ peerId: PAGE_SESSION_ID, connectionId: PAGE_SESSION_ID }];
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket,
        name: 'server-1',
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: () => recipients,
            resolveGroupRecipients: () => recipients,
            resolveBroadcastRecipients: () => recipients
        },
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER })
    });
    onTestFinished(() => service.dispose());
    const router = new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        authorizeRoomMessage: () => true
    });
    installRallarCrdtWsTopics(router, { logRepository: log });
    router.install();
}

async function connectSocketClient() {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const socket = new JsonWebSocketClient('ws://server', createPassThroughTransportFaultPort());
    const connected = socket.connect();
    await Promise.resolve();
    TestWebSocket.instances.at(-1)!.open();
    await connected;
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(new Map()),
        socket,
        sessionId: PAGE_SESSION_ID,
        serverPeerId: 'server-1',
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeALOutboundTransportMessage }),
        outboundSettlements: () => {}
    });
    service.enableDefaultCallbacks();
    onTestFinished(() => service.close());
    return service;
}

/** The page's CRDT messages straight on its real socket service, without the message facade's bookkeeping. */
function createPageTransport(socket: Awaited<ReturnType<typeof connectSocketClient>>): RallarCrdtMessageTransport {
    return {
        ws: {
            send: async (input) => {
                const sent = socket.sendLive(newALBroadcastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: PAGE_SESSION_ID,
                    route: newALRoute(input.topicId, ROOM_REF.groupId, crypto.randomUUID()),
                    scope: 'room',
                    typeId: input.typeId,
                    resource: input.payload,
                    options: { groupRef: ROOM_REF, ttlMs: 30_000 }
                }));
                return { transport: 'ws', status: sent === 'sent' ? 'sent' : 'failed' };
            },
            onMessage: (selector, handler) => {
                const id = crypto.randomUUID();
                socket.onAnyInboxMessageDo(id, {
                    onMessage: async (message) => {
                        if (message.route.topicId === selector.topicId && message.payload.typeId === selector.typeId) {
                            await handler({
                                payload: JSON.parse(message.payload.resource),
                                topicId: message.route.topicId,
                                typeId: message.payload.typeId,
                                transport: 'ws'
                            });
                        }
                    }
                });
                return () => socket.removeAnyInboxMessageCallback(id);
            }
        }
    };
}

function toCatchUpAnswers(frame: string): SentCatchUpAnswer[] {
    const message = parseALWireText(frame) as unknown as ALMessage;
    return message.payload.typeId === RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID
        ? [{
            payloadBytes: computeUtf8ByteLength(message.payload.resource),
            envelopeBytes: computeUtf8ByteLength(JSON.stringify(message)),
            response: JSON.parse(message.payload.resource) as RallarCrdtCatchUpResponseEnvelope
        }]
        : [];
}
