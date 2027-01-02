import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { toBrowserSessionALInboundRuntimeStoreId } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    configureBrowserALRuntimeStores,
    createBrowserALVolatileInboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { BrowserStateCacheLifecycle } from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import * as clientCoMemberViewsRepository from '@shared-web/browser/state-cache/client-co-member-views-repository.ts';
import {
    createBrowserWebSocketInbox,
    type BrowserWebSocketInbox
} from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import { newALBroadcastMessage, newALEventRoute, newALMulticastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { ALRuntimeStorage } from '@shared/alm/storage/al-runtime-storage.ts';
import { createPassThroughALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { toClientCoMemberView } from '@shared/api/client-types.ts';
import { DEFAULT_STATE_APPLICATION_ID, DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';
import { createPassThroughGroupStateSnapshotChangeSink } from '@shared/repository/group-state-snapshot-change-sink.ts';
import { findGroupStateSnapshotByRef, setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type WsQueueBoxClientService from '@shared/services/ws-queue-box-client-service.ts';

import '../../setup-browser-indexeddb.ts';

import { captureConsoleErrors } from '../../capture-console-errors.ts';
import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { decodeSentALMessage } from '../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultVolatileSessionBudget } from '../default-volatile-session-budget.ts';
import {
    createClientSnapshot,
    createGroupSnapshot,
    createGroupStateDeltaEnvelope,
    createWebRtcGroupManager,
    toSnapshotPageMessages,
    withGroupCausalRevision
} from '../state-cache/browser-state-cache-lifecycle-fixtures.ts';
import {
    clientData,
    openWsClient,
    readCreatedSocket,
    resolveWsClientCheckpointStores
} from './browser-ws-client-fixture.ts';

const ROOM = {
    applicationId: DEFAULT_STATE_APPLICATION_ID,
    workspaceId: DEFAULT_STATE_WORKSPACE_ID,
    groupId: 'room-1'
};
const SLOW_APP = 'slow-app';
const SETTLE_MS = 800;
const CLOCK_STEP_MS = 20;
/** A pass of the worker reads its three statuses. */
const READS_PER_PASS = 3;
/** More rows than two pages of the inbound worker. */
const WAITING_BACKLOG = 40;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.stubGlobal('WebSocket', TestWebSocket);
    configureTestCacheRepositories();
    const runtimeStorage = new ALRuntimeStorage();
    onTestFinished(async () => {
        try {
            await runtimeStorage.close();
        }
        finally {
            vi.clearAllTimers();
            vi.useRealTimers();
            vi.unstubAllGlobals();
            TestWebSocket.instances.length = 0;
        }
    });
    configureBrowserALRuntimeStores(clientData.sessionId, {
        runtimeStorage,
        scope: defaultStateScope(),
        diagnosticsPorts: toRallarDiagnosticsPorts(undefined)
    });
});

// A connect installs the state cache's consumer with the socket, and attaches the app's listeners once its snapshots are
// read (`initialise-browser-middleware.ts`, then the `ws-inbox` step of `browser-lifecycle-composition.ts`).
describe('the WS inbox while a page connects', () => {
    it('hands the app a message that arrived before its listeners were attached, and confirms none before', async () => {
        const connecting = await openConnectingClient();
        const app = createAppInbox();
        const message = createArrival('first');

        await accept(connecting.service, message);
        await advance(SETTLE_MS);
        const confirmedBefore = readConfirmedMsgIds();
        app.attachTo(connecting.service);
        await advance(20_000);

        expect({ confirmedBefore, received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({
            confirmedBefore: [],
            received: [message.id.msgId],
            confirmed: [message.id.msgId]
        });
    });

    it('hands over an ordered conversation in its order, each message once, also when the server sent copies', async () => {
        const connecting = await openConnectingClient();
        const app = createAppInbox();
        const messages = [1, 2, 3, 4].map((seq) => createOrderedArrival(seq));

        for (const message of [messages[0], messages[2], messages[1], messages[2], messages[3], messages[0]]) {
            await connecting.service.acceptIncomingMessage(message);
        }
        await advance(SETTLE_MS);
        expect({ received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({ received: [], confirmed: [] });
        app.attachTo(connecting.service);
        await advance(5_000);

        expect(app.received).toEqual(messages.map((message) => message.id.msgId));
    });

    it('never hands over or confirms a message that expired while it waited, and frees what it held', async () => {
        const connecting = await openConnectingClient();
        const app = createAppInbox();
        const expiring = createArrival('expiring', 1_000);
        const lasting = createArrival('lasting');

        await accept(connecting.service, expiring);
        await accept(connecting.service, lasting);
        await advance(1_500);
        app.attachTo(connecting.service);
        await advance(60_000);

        expect({ received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({
            received: [lasting.id.msgId],
            confirmed: [lasting.id.msgId]
        });
        expect(connecting.budget.readReport(Date.now()).usage.admissions).toBe(0);
    });

    it('gives the state cache its snapshots while more app messages wait than the worker reads at once', async () => {
        const connecting = await openConnectingClient();
        const app = createAppInbox();
        const waiting = Array.from({ length: WAITING_BACKLOG }, (_, index) => createArrival(`waiting-${index}`));
        const view = createCoMemberView();

        for (const message of [...waiting, ...createCoMemberViewPages(view)]) {
            await accept(connecting.service, message);
        }
        await advance(SETTLE_MS);

        expect(clientCoMemberViewsRepository.getAllClientCoMemberViews()).toEqual([view]);
        expect({ received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({ received: [], confirmed: [] });
        app.attachTo(connecting.service);
        await advance(5_000);
        expect([...app.received].sort()).toEqual(expect.arrayContaining(waiting.map((message) => message.id.msgId).sort()));
        expect(new Set(app.received).size).toBe(app.received.length);
    });

    it('gives a room event to the state cache at once, and to the app once it listens, confirmed a single time', async () => {
        const connecting = await openConnectingClient();
        const app = createAppInbox(AppTopics.groupStateEvent);
        const event = createRoomEvent();

        await accept(connecting.service, event);
        await advance(SETTLE_MS);
        expect(findGroupStateSnapshotByRef(ROOM)?.causalRevision).toEqual({ groupRevision: 2, presenceRevision: 2 });
        expect({ received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({
            received: [],
            confirmed: [event.id.msgId]
        });
        app.attachTo(connecting.service);
        await advance(5_000);

        expect({ received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({
            received: [event.id.msgId],
            confirmed: [event.id.msgId]
        });
    });

    it('gives the state cache a room event that came before it listened, without waiting for the app', async () => {
        const opened = await openSocketClient();
        const event = createRoomEvent();
        await accept(opened.service, event);
        await advance(SETTLE_MS);
        expect(readConfirmedMsgIds()).toEqual([]);

        attachStateCache(opened.service);
        await advance(SETTLE_MS);

        expect(findGroupStateSnapshotByRef(ROOM)?.causalRevision).toEqual({ groupRevision: 2, presenceRevision: 2 });
        expect(readConfirmedMsgIds()).toEqual([event.id.msgId]);
    });

    it('leaves the worker idle while a message waits', async () => {
        const connecting = await openConnectingClient();
        await accept(connecting.service, createArrival('waiting'));
        await advance(SETTLE_MS);
        const reads = countWorkPageReads(connecting);
        await advance(10_000);
        const readsWhileWaiting = reads();

        const empty = await openConnectingClient();
        await advance(SETTLE_MS);
        const emptyReads = countWorkPageReads(empty);
        await advance(10_000);

        expect(readsWhileWaiting).toBeLessThanOrEqual(emptyReads() + READS_PER_PASS);
    });

    it('completes and confirms a message of a topic the attached app has no listener for', async () => {
        const connecting = await openConnectingClient();
        const app = createAppInbox('another.type');
        const message = createArrival('unheard');

        await accept(connecting.service, message);
        app.attachTo(connecting.service);
        await advance(SETTLE_MS);

        expect({ received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({
            received: [],
            confirmed: [message.id.msgId]
        });
    });

    it('confirms nothing of a connect that was cut off, and hands the app the copy the next connect receives', async () => {
        const cutOff = await openConnectingClient();
        const app = createAppInbox();
        const message = createArrival('resent');
        await accept(cutOff.service, message);
        await advance(SETTLE_MS);
        await cutOff.service.close(1000, 'connect-failed');
        await advance(60_000 - SETTLE_MS * 2);
        expect({ received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({ received: [], confirmed: [] });

        const next = await openConnectingClient();
        await accept(next.service, message);
        await advance(SETTLE_MS);
        expect(readConfirmedMsgIds()).toEqual([]);
        app.attachTo(next.service);
        await advance(5_000);

        expect({ received: app.received, confirmed: readConfirmedMsgIds() }).toEqual({
            received: [message.id.msgId],
            confirmed: [message.id.msgId]
        });
    });

    it('hands the app a room event also after more snapshots than a session keeps', async () => {
        const connecting = await openConnectingClient();
        const app = createAppInbox(AppTopics.groupStateEvent);
        const event = createRoomEvent();
        const view = createCoMemberView();

        for (let index = 0; index <= AL_VOLATILE_SESSION_LIMITS.maxAdmissions; index += 1) {
            await connecting.service.acceptIncomingMessage(createCoMemberViewPages(view)[0]);
            await advance(CLOCK_STEP_MS);
        }
        await accept(connecting.service, event);
        await advance(SETTLE_MS);
        app.attachTo(connecting.service);
        await advance(SETTLE_MS);

        expect(app.received).toEqual([event.id.msgId]);
    });

    it('hands over no room event that expired while it waited, and reports no failure', async () => {
        const errors = captureConsoleErrors();
        const connecting = await openConnectingClient();
        const app = createAppInbox(AppTopics.groupStateEvent);

        await accept(connecting.service, createRoomEvent(2_000));
        await advance(2_500);
        app.attachTo(connecting.service);
        await advance(SETTLE_MS);

        expect(app.received).toEqual([]);
        expect(errors).toEqual([]);
    });

    it('keeps a later room event behind the hand-over of an earlier one', async () => {
        const connecting = await openConnectingClient();
        const [first, second] = [createRoomEvent(), createRoomEvent()];
        await accept(connecting.service, first);
        await advance(SETTLE_MS);

        const app = attachSlowApp(connecting.service);
        await accept(connecting.service, second);
        await advance(SETTLE_MS);
        const handedWhileSlow = [...app.handed];
        app.finish();
        await advance(SETTLE_MS);

        expect(handedWhileSlow).toEqual([first.id.msgId]);
        expect(app.handed).toEqual([first.id.msgId, second.id.msgId]);
    });

    it('hands over the next room events when a listener throws on the first', async () => {
        const errors = captureConsoleErrors();
        const connecting = await openConnectingClient();
        const [failing, next, later] = [createRoomEvent(), createRoomEvent(), createRoomEvent()];
        await accept(connecting.service, failing);
        await accept(connecting.service, next);
        await advance(SETTLE_MS);

        const received: string[] = [];
        connecting.service.onAnyInboxMessageDo('app', {
            onMessage: async (message) => {
                if (message.id.msgId === failing.id.msgId) {
                    throw new Error('The listener failed');
                }
                received.push(message.id.msgId);
            }
        });
        await advance(SETTLE_MS);
        expect(received).toEqual([next.id.msgId]);
        await accept(connecting.service, later);
        await advance(SETTLE_MS);

        expect(received).toEqual([next.id.msgId, later.id.msgId]);
        expect(errors).toHaveLength(1);
    });

    it('keeps the room events a detached app was not handed for the next attachment, with those that came since', async () => {
        const connecting = await openConnectingClient();
        const [first, second, third] = [createRoomEvent(), createRoomEvent(), createRoomEvent()];
        await accept(connecting.service, first);
        await accept(connecting.service, second);
        await advance(SETTLE_MS);

        const detached = attachSlowApp(connecting.service);
        await accept(connecting.service, third);
        await advance(SETTLE_MS);
        connecting.service.removeAnyInboxMessageCallback(SLOW_APP);
        detached.finish();
        await advance(SETTLE_MS);
        const app = createAppInbox(AppTopics.groupStateEvent);
        app.attachTo(connecting.service);
        await advance(SETTLE_MS);

        expect({ detached: detached.handed, next: app.received }).toEqual({
            detached: [first.id.msgId],
            next: [second.id.msgId, third.id.msgId]
        });
    });

    it('hands a stored message to the next client when the app left before it got it', async () => {
        const left = await openConnectingClient();
        const message = createArrival('stored', 90_000, 'local-inbox');
        await accept(left.service, createRoomEvent());
        await advance(SETTLE_MS);

        const detached = attachSlowApp(left.service);
        await accept(left.service, message);
        await advance(SETTLE_MS);
        left.service.removeAnyInboxMessageCallback(SLOW_APP);
        const closed = left.service.close(1000, 'left');
        detached.finish();
        await advance(SETTLE_MS);
        await closed;
        expect(detached.handed).not.toContain(message.id.msgId);

        const next = await openConnectingClient();
        const app = createAppInbox();
        app.attachTo(next.service);
        await advance(60_000);
        expect(app.received).toEqual([message.id.msgId]);
    });

    it('hands nothing that waited to an app once its client is closed', async () => {
        const connecting = await openConnectingClient();
        const [first, second] = [createRoomEvent(), createRoomEvent()];
        await accept(connecting.service, first);
        await accept(connecting.service, second);
        await advance(SETTLE_MS);

        const app = attachSlowApp(connecting.service);
        await advance(SETTLE_MS);
        const closed = connecting.service.close(1000, 'left');
        app.finish();
        await advance(SETTLE_MS);
        await closed;

        expect(app.handed).toEqual([first.id.msgId]);
    });
});

/** Advances the clock in steps and lets the memory IndexedDB, which answers in real turns, answer between them. */
async function advance(durationMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += CLOCK_STEP_MS) {
        await vi.advanceTimersByTimeAsync(Math.min(CLOCK_STEP_MS, durationMs - elapsedMs));
        await new Promise((resolve) => setImmediate(resolve));
    }
}

interface ConnectingClient {
    readonly service: WsQueueBoxClientService;
    readonly budget: ReturnType<typeof createDefaultVolatileSessionBudget>;
    readonly workQueue: ReturnType<typeof createBrowserALVolatileInboundRuntimeStores>['workQueue'];
}

/** A client at the point of a connect where its state cache listens and its app does not yet. */
async function openConnectingClient(): Promise<ConnectingClient> {
    const opened = await openSocketClient();
    attachStateCache(opened.service);
    return opened;
}

function attachStateCache(service: WsQueueBoxClientService): void {
    new BrowserStateCacheLifecycle().initialise({
        inbox: service,
        webRtcGroupManager: createWebRtcGroupManager(),
        clientData,
        groupStateDiagnostics: createPassThroughGroupStateSnapshotChangeSink()
    });
}

/** A client whose socket is open and that nobody listens to yet. */
async function openSocketClient(): Promise<ConnectingClient> {
    const budget = createDefaultVolatileSessionBudget();
    const inboundVolatileStores = createBrowserALVolatileInboundRuntimeStores(
        toBrowserSessionALInboundRuntimeStoreId(clientData.sessionId),
        budget,
        { storage: createPassThroughALStorageEventSink(), nowMs: Date.now, workNowMs: Date.now }
    );
    const qboxEngine = new InboxOutboxEngine();
    qboxEngine.start();
    const service = await openWsClient({
        budget,
        qboxEngine,
        inboundVolatileStores,
        checkpointStores: resolveWsClientCheckpointStores()
    });
    return { service, budget, workQueue: inboundVolatileStores.workQueue };
}

/** Counts the pages the client's worker reads from now on. */
function countWorkPageReads({ workQueue }: ConnectingClient): () => number {
    const readWorkPage = workQueue.readWorkPage.bind(workQueue);
    let reads = 0;
    vi.spyOn(workQueue, 'readWorkPage').mockImplementation(async (request) => {
        reads += 1;
        return await readWorkPage(request);
    });
    return () => reads;
}

interface AppInbox {
    readonly received: readonly string[];
    attachTo(service: WsQueueBoxClientService): void;
}

/** An app that listens to one message type since before the connect. */
function createAppInbox(typeId = 'chat.message.v1'): AppInbox {
    const inbox: BrowserWebSocketInbox = createBrowserWebSocketInbox({ readMiddleware: () => undefined });
    const received: string[] = [];
    inbox.subscribe({
        id: 'messages',
        order: 20,
        onMessage: (message) => {
            if (message.payload.typeId === typeId) {
                received.push(message.id.msgId);
            }
        }
    });
    return {
        received,
        attachTo: (service) => inbox.attach({ middleware: { webSocketQueueBox: service } } as ApiMiddleware)
    };
}

/** An app whose listener does not return until it is told to finish. */
function attachSlowApp(service: WsQueueBoxClientService): { readonly handed: readonly string[]; readonly finish: () => void; } {
    const handed: string[] = [];
    const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
    service.onAnyInboxMessageDo(SLOW_APP, {
        onMessage: async (message) => {
            handed.push(message.id.msgId);
            await finished;
        }
    });
    return { handed, finish };
}

async function accept(service: WsQueueBoxClientService, message: ALMessage): Promise<void> {
    expect((await service.acceptIncomingMessage(message)).right).toMatchObject({ kind: expect.stringMatching(/^(admitted|pending-admission)$/u) });
}

function createArrival(resourceId: string, ttlMs = 90_000, durability: ALDurabilityAlgo = 'volatile'): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: { topicId: 'chat', resourceId, contextId: 'conversation' },
        toPeerId: clientData.sessionId,
        typeId: 'chat.message.v1',
        resource: {},
        options: { ttlMs, ack: 'receiver', reliability: 'at-least-once', qos: { durability: { algo: durability } } }
    });
}

function createOrderedArrival(seq: number): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'session-b',
        route: { topicId: 'chat', resourceId: `ordered-${seq}`, contextId: ROOM.groupId },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: {},
        options: { ttlMs: 90_000, ack: 'receiver', reliability: 'at-least-once', orderingKey: 'chat', seq }
    });
    // The server records for each recipient what it sent before; none is listed when that is the number before.
    return { ...message, ordering: { ...message.ordering, priorSeqByRecipient: {} } };
}

/** The second revision of a room whose first one the state cache holds. */
function createRoomEvent(ttlMs = 90_000): ALMessage {
    const first = createGroupSnapshot({ ...ROOM, sessionIds: [clientData.sessionId, 'session-b'], snapshotVersion: 1 });
    setGroupStateSnapshot(first);
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: newALEventRoute(AppTopics.groupStateEvent, ROOM.groupId, 'event-2'),
        scope: 'room',
        typeId: AppTopics.groupStateEvent,
        resource: createGroupStateDeltaEnvelope(
            withGroupCausalRevision(first, { groupRevision: 2, presenceRevision: 2 }),
            first.causalRevision
        ),
        options: { groupRef: ROOM, ttlMs, ack: 'receiver', reliability: 'at-least-once' }
    });
}

function createCoMemberView() {
    return toClientCoMemberView(createClientSnapshot({
        principalId: 'bob',
        sessionId: 'session-b',
        applicationId: DEFAULT_STATE_APPLICATION_ID,
        workspaceId: DEFAULT_STATE_WORKSPACE_ID,
        snapshotVersion: 3
    }));
}

function createCoMemberViewPages(view: ReturnType<typeof createCoMemberView>): readonly ALMessage[] {
    return toSnapshotPageMessages(newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: newALEventRoute(AppTopics.clientStateCoMemberView, 'bob', 'bob'),
        scope: 'all',
        typeId: AppTopics.clientStateCoMemberView,
        resource: view
    }));
}

function readConfirmedMsgIds(): readonly string[] {
    return readCreatedSocket().sent.map((frame) => parseALControlMessage(decodeSentALMessage(frame)))
        .flatMap((control) => control?.type === 'ack' ? [control.payload.ackedMsgId] : []);
}
