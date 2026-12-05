import { installRallarCrdtWsTopics } from '@shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts';
import {
    RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES,
    RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES
} from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { requireRallarCrdtUpdate } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/crdt/require-rallar-crdt-update.ts';
import { createRallarCrdtMessageTransport } from '@shared-web/browser/crdt/create-rallar-crdt-message-transport.ts';
import type { RallarCrdtDocument, RallarCrdtOpenScope } from '@shared-web/browser/crdt/rallar-crdt-contracts.ts';
import type { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import type { RallarMessage, RallarMessageHandler } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import {
    normalizeRallarMessageSelector,
    type RallarMessageSelectorInput
} from '@shared-web/browser/messages/rallar-message-selectors.ts';
import { createRallarCrdtFacade } from '@shared-web/browser/rallar-crdt.ts';
import { createRallarDataFacade, type RallarDataScope } from '@shared-web/browser/rallar-data.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import {
    RALLAR_CRDT_PROTOCOL_VERSION,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_SYNC_REQUEST_TYPE_ID,
    RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    rallarCrdtBatch,
    type RallarCrdtOperationBatch,
    type RallarCrdtSyncRequestEnvelope,
    type RallarCrdtTransportStrategy,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { describe, expect, it, onTestFinished } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createBrowserMessageSenderFixture, toQueuedMessageAdmission } from '../messages/browser-message-sender-fixture.ts';
import { requireRefusal } from './rallar-crdt-test-runtime.ts';

/** The room the sender fixture resolves every room send to. */
const ROOM_REF: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
/** The page's own payload limit, which the sender fixture validates every send against. */
const PAGE_MAX_PAYLOAD_BYTES = 64 * 1024;
/** A register value that takes the update's serialized envelope past 16 KiB and keeps it under 64 KiB. */
const OVERSIZED_TITLE = 'x'.repeat(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES + 1024);
/** The dispatch's refusal detail, which the CRDT transport hands the document as its send's reason. */
const OVERSIZED_DETAIL = 'The payload is over its topic\'s declared limit.';

/** One page: its own sender, dispatch and CRDT facade over the carriers' outbox doubles. */
interface DeclaredLimitFixture {
    /** Absent `scope`, the shared room document. */
    openDocument(strategy: RallarCrdtTransportStrategy, scope?: RallarCrdtOpenScope): Promise<RallarCrdtDocument<TitleDocument>>;
    /** Every message a carrier's outbox admitted, in admission order. */
    readonly admitted: CarrierAdmission[];
    /** What the test changes about the page's carriers between calls. */
    readonly carriers: CarrierConditions;
    readonly receive: DeclaredLimitReceive;
}

/** Hands one page's receive handlers on one carrier a message of one CRDT type, as a peer's would arrive. */
type DeclaredLimitReceive = (carrier: ALDeliveryCarrier, typeId: string, payload: object) => Promise<void>;

interface CarrierConditions {
    /** While false, the page has no live CRDT transport at all. */
    live: boolean;
    /** While set, each carrier's outbox answers every send with a failed admission of this detail. */
    storageFailure: string | undefined;
}

interface CarrierAdmission {
    readonly carrier: ALDeliveryCarrier;
    readonly typeId: string;
    /** The payload resource a carrier's outbox took. */
    readonly resource: string;
}

interface CapturedHandler {
    readonly carrier: ALDeliveryCarrier;
    readonly typeId: string | undefined;
    deliver(payload: object): Promise<void>;
}

interface TitleDocument {
    readonly title?: string;
    readonly summary?: string;
}

/**
 * The page refuses, at the origin and on every carrier, a CRDT update over the 16 KiB the server's update topic
 * declares, and the document states that refusal to the application: the mutation answers `Left`, and the update
 * stays pending and is listed failed for good, while the edit stays in the local document. The ALM limits page and
 * the CRDT guide state the same. The CRDT document sends through the real `createRallarCrdtMessageTransport` over a
 * real `BrowserRallarMessageSender` and `BrowserRallarMessageDispatch`, asking the policy the server's own CRDT topic
 * declarations advertise; only the carriers' outbox admissions are doubles, and they record what reached them.
 */
describe('a CRDT update over the update topic\'s declared limit (A7)', () => {
    it.each<RallarCrdtTransportStrategy>(['ws', 'rtc', 'ws-then-rtc', 'rtc-with-ws-fallback'])(
        'on %s: applyLocal answers Left refused/oversized with the update, which stays pending and is listed failed for good',
        async (strategy) => {
            const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
            const document = await fixture.openDocument(strategy);
            const sentBefore = document.health().liveSentUpdateCount;

            const refusal = requireRefusal(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

            // The update envelope, as for any local edit; the dispatch counts it serialized.
            expect(refusal).toMatchObject({
                kind: 'refused',
                reason: 'oversized',
                update: { replicaId: 'replica-a', payload: toTitleEdit(OVERSIZED_TITLE) }
            });
            const oversized = refusal.update;
            expect(computeUtf8ByteLength(JSON.stringify(oversized))).toBeGreaterThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES);
            expect(computeUtf8ByteLength(JSON.stringify(oversized))).toBeLessThan(PAGE_MAX_PAYLOAD_BYTES);
            // The edit is in the local document; no carrier took it.
            expect(document.read()).toEqual({ title: OVERSIZED_TITLE });
            expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
            expect(document.pendingUpdates()).toEqual([oversized]);
            expect(document.failedPendingUpdates()).toEqual([
                { update: oversized, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
            ]);
            expect(document.health()).toMatchObject({
                pendingUpdateCount: 1,
                updateLogLag: 1,
                failedPendingUpdateCount: 1,
                lastLiveSendStatus: 'failed',
                lastSyncError: OVERSIZED_DETAIL,
                liveSentUpdateCount: sentBefore
            });

            const small = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit('short')));

            expect(small).toMatchObject({ replicaId: 'replica-a', payload: toTitleEdit('short') });
            expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(toAdmittingCarriers(strategy));
            expect(document.pendingUpdates().map((update) => update.updateId)).toEqual([oversized.updateId, small.updateId]);
            expect(document.failedPendingUpdates().map((failed) => failed.update.updateId)).toEqual([oversized.updateId]);
            // An admitted send replaces the send status; it does not clear the error the refused send stated.
            expect(document.health()).toMatchObject({
                lastLiveSendStatus: 'sent',
                lastSyncError: OVERSIZED_DETAIL,
                failedPendingUpdateCount: 1
            });
        }
    );

    it('an update over the page\'s own payload limit is stated the same way, with that limit\'s text', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('rtc-with-ws-fallback');

        const refusal = requireRefusal(await document.applyLocal(toTitleEdit('x'.repeat(PAGE_MAX_PAYLOAD_BYTES))));

        expect(refusal).toMatchObject({ kind: 'refused', reason: 'oversized' });
        expect(document.pendingUpdates()).toEqual([refusal.update]);
        expect(document.failedPendingUpdates()).toEqual([
            {
                update: refusal.update,
                failedAtEpochMs: expect.any(Number),
                retryable: false,
                reason: `Payload exceeds ${PAGE_MAX_PAYLOAD_BYTES} bytes.`
            }
        ]);
    });

    it('the failed entry states the refusal\'s own text when an earlier carrier failed for another reason', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        // RTC carries room documents only, so the RTC leg of an app document's send fails before the WS leg is refused.
        const document = await fixture.openDocument('rtc-with-ws-fallback', { kind: 'app' });

        const refusal = requireRefusal(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        expect(document.failedPendingUpdates()).toEqual([
            { update: refusal.update, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
        ]);
    });

    it('a manual sync sends the pending update again, which is refused again: it ends deferred and leaves the failed entry as it was', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        const refusal = requireRefusal(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));
        const [listed] = document.failedPendingUpdates();

        expect(await document.sync()).toMatchObject({
            status: 'deferred',
            sentUpdateCount: 0,
            pendingUpdateCount: 1,
            reason: OVERSIZED_DETAIL,
            error: undefined
        });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([refusal.update]);
        expect(document.failedPendingUpdates()).toHaveLength(1);
        expect(document.failedPendingUpdates()[0]).toBe(listed);
        // The deferred sync clears the error the refused send stated.
        expect(document.health()).toMatchObject({
            lastSyncError: undefined,
            liveRetriedUpdateCount: 1,
            failedPendingUpdateCount: 1
        });
    });

    it('a peer\'s sync request is answered with the refused update inside a sync response, which the 64 KiB sync limit admits', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        const refusal = requireRefusal(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        await fixture.receive('ws', RALLAR_CRDT_SYNC_REQUEST_TYPE_ID, toPeerSyncRequest(document.ref));

        const responses = fixture.admitted.filter((admission) => admission.typeId === RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID);
        expect(responses.map((admission) => admission.carrier)).toEqual(['ws']);
        expect(JSON.parse(responses[0].resource)).toMatchObject({ updates: [toWireUpdateMatch(refusal.update)] });
        expect(computeUtf8ByteLength(responses[0].resource)).toBeGreaterThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES);
        expect(computeUtf8ByteLength(responses[0].resource)).toBeLessThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES);
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([refusal.update]);
    });

    it('a peer that holds a later edit blocked on the refused update receives it in the sync response its own sync() asks for', async () => {
        const room: DeclaredLimitReceive[] = [];
        const pageA = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy(), 'replica-a', room);
        const pageB = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy(), 'replica-b', room);
        const documentA = await pageA.openDocument('ws');
        const documentB = await pageB.openDocument('ws');

        const refusal = requireRefusal(await documentA.applyLocal(toTitleEdit(OVERSIZED_TITLE)));
        const small = requireRallarCrdtUpdate(await documentA.applyLocal(toSummaryEdit('short')));

        // The admitted edit names the refused update as its parent, so page B holds it and applies nothing.
        expect(small.parents).toEqual([refusal.update.updateId]);
        expect(toAdmittedCarriers(pageA, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(['ws']);
        expect(documentB.read()).toEqual({});
        expect(documentB.health()).toMatchObject({ liveDependencyBlockedUpdateCount: 1, liveReceivedUpdateCount: 0 });

        await documentB.sync();

        const responses = pageA.admitted.filter((admission) => admission.typeId === RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID);
        expect(responses.at(-1)).toMatchObject({ carrier: 'ws' });
        expect(JSON.parse(responses.at(-1)?.resource ?? '{}')).toMatchObject({ updates: [toWireUpdateMatch(refusal.update)] });
        expect(documentB.read()).toEqual({ title: OVERSIZED_TITLE, summary: 'short' });
        expect(documentB.dependencyBlockedUpdates()).toEqual([]);
        expect(documentB.health()).toMatchObject({ seenUpdateCount: 2 });
        // Page A still holds the refused update pending and failed: the server stores neither copy of it.
        expect(documentA.pendingUpdates().map((update) => update.updateId)).toEqual([refusal.update.updateId, small.updateId]);
        expect(documentA.failedPendingUpdates().map((failed) => failed.update.updateId)).toEqual([refusal.update.updateId]);
    });

    it('an update made while no carrier is up answers Right and stays pending; a later sync that the page refuses lists it failed, once', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        fixture.carriers.live = false;
        const document = await fixture.openDocument('ws');

        const oversized = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        expect(oversized).toMatchObject({ replicaId: 'replica-a', payload: toTitleEdit(OVERSIZED_TITLE) });
        expect(document.pendingUpdates()).toEqual([oversized]);
        expect(document.failedPendingUpdates()).toEqual([]);

        fixture.carriers.live = true;

        // The sync result's type is unchanged: it ends deferred with the refusal's text, and still counts the update pending.
        expect(await document.sync()).toMatchObject({
            status: 'deferred',
            sentUpdateCount: 0,
            pendingUpdateCount: 1,
            reason: OVERSIZED_DETAIL,
            error: undefined
        });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([oversized]);
        expect(document.failedPendingUpdates()).toEqual([
            { update: oversized, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
        ]);
        expect(document.health()).toMatchObject({
            pendingUpdateCount: 1,
            failedPendingUpdateCount: 1,
            liveRetriedUpdateCount: 1
        });
        expect(document.read()).toEqual({ title: OVERSIZED_TITLE });
        const [listed] = document.failedPendingUpdates();

        // A second sync sends the pending update again and is refused again; the entry is the one already listed.
        await document.sync();
        expect(document.health()).toMatchObject({ liveRetriedUpdateCount: 2, failedPendingUpdateCount: 1 });
        expect(document.failedPendingUpdates()[0]).toBe(listed);
    });

    it('a send that fails for a reason that can pass answers Right and stays pending, and a later sync sends it', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        fixture.carriers.storageFailure = 'Storage failed';

        const update = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit('short')));

        expect(update).toMatchObject({ replicaId: 'replica-a', payload: toTitleEdit('short') });
        expect(document.pendingUpdates()).toEqual([update]);
        expect(document.failedPendingUpdates()).toEqual([]);
        expect(document.health()).toMatchObject({
            pendingUpdateCount: 1,
            failedPendingUpdateCount: 0,
            lastLiveSendStatus: 'failed',
            lastSyncError: 'Storage failed'
        });

        fixture.carriers.storageFailure = undefined;

        expect(await document.sync()).toMatchObject({ status: 'synced', sentUpdateCount: 1 });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(['ws']);
        expect(document.failedPendingUpdates()).toEqual([]);
    });
});

function toAdmittedCarriers(fixture: DeclaredLimitFixture, typeId: string): ALDeliveryCarrier[] {
    return fixture.admitted.filter((admission) => admission.typeId === typeId).map((admission) => admission.carrier);
}

/** The carriers a CRDT update reaches when the first one admits it: `ws-then-rtc` sends it on both. */
function toAdmittingCarriers(strategy: RallarCrdtTransportStrategy): ALDeliveryCarrier[] {
    switch (strategy) {
        case 'ws':
            return ['ws'];
        case 'ws-then-rtc':
            return ['ws', 'rtc'];
        default:
            return ['rtc'];
    }
}

function toTitleEdit(title: string): RallarCrdtOperationBatch {
    return rallarCrdtBatch([{ kind: 'register.set', path: ['title'], policy: 'lww', value: title }]);
}

function toSummaryEdit(summary: string): RallarCrdtOperationBatch {
    return rallarCrdtBatch([{ kind: 'register.set', path: ['summary'], policy: 'lww', value: summary }]);
}

/** What identifies one update inside a serialized frame, which drops the envelope's absent fields. */
function toWireUpdateMatch(update: RallarCrdtUpdateEnvelope): Pick<RallarCrdtUpdateEnvelope, 'updateId' | 'payload'> {
    return { updateId: update.updateId, payload: update.payload };
}

function toPeerSyncRequest(document: RallarCrdtSyncRequestEnvelope['document']): RallarCrdtSyncRequestEnvelope {
    return {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document,
        requestId: 'peer-sync-request-1',
        replicaId: 'replica-b',
        createdAtEpochMs: 1,
        knownUpdateIds: [],
        maxUpdateCount: 100
    };
}

/** What a WS server that installs the CRDT topics, and declares nothing else, advertises at connect. */
function toAdvertisedCrdtTopicPolicy(): RallarServerWsTopicPolicy {
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        outbox: new InMemoryQueueBox(),
        socket: new JsonWebSocketServer(),
        name: 'server-1'
    });
    onTestFinished(() => service.dispose());
    const router = new RallarServerWsRouter(service, { grantedTopics: new WsGrantedTopicSet() });
    installRallarCrdtWsTopics(router);
    return router.getTopicPolicy();
}

/**
 * `room` holds the receive of every page of one room: what one page's carrier admits, every other page of the room
 * receives on that carrier before the admission is answered. Absent, the page is alone.
 */
function createDeclaredLimitFixture(
    wsTopicPolicy: RallarServerWsTopicPolicy,
    replicaId = 'replica-a',
    room: DeclaredLimitReceive[] = []
): DeclaredLimitFixture {
    const admitted: CarrierAdmission[] = [];
    const handlers: CapturedHandler[] = [];
    const carriers: CarrierConditions = { live: true, storageFailure: undefined };
    const receive: DeclaredLimitReceive = async (carrier, typeId, payload) => {
        const selected = handlers.filter((captured) => captured.carrier === carrier && captured.typeId === typeId);
        for (const captured of selected) {
            await captured.deliver(payload);
        }
    };
    room.push(receive);
    const admit = (carrier: ALDeliveryCarrier) => ({
        enqueueOutboxIfAbsent: async (message: ALMessage) => {
            if (carriers.storageFailure !== undefined) {
                return await Promise.resolve(toFailedMessageAdmission(message, carriers.storageFailure));
            }
            const { typeId, resource } = message.payload;
            admitted.push({ carrier, typeId, resource });
            for (const peerReceive of room.filter((pageReceive) => pageReceive !== receive)) {
                await peerReceive(carrier, typeId, JSON.parse(resource) as object);
            }
            return toQueuedMessageAdmission(message);
        }
    });
    const middleware = createDefaultApiMiddlewareTestDouble({
        middleware: { webSocketQueueBox: admit('ws'), rtcRxStreamer: admit('rtc'), wsTopicPolicy }
    });
    const { sender } = createBrowserMessageSenderFixture(PAGE_MAX_PAYLOAD_BYTES, undefined, middleware);
    const transport = createRallarCrdtMessageTransport(toCapturingMessagesOperations(sender, handlers));
    const facade = createRallarCrdtFacade({
        data: createRallarDataFacade({
            manager: new RepositoryManager(),
            resolveScopeKey: (scope: RallarDataScope) => String(scope)
        }),
        readTransport: () => carriers.live ? transport : undefined
    });
    return {
        admitted,
        carriers,
        receive,
        openDocument: async (strategy, scope = { kind: 'room', roomRef: ROOM_REF }) =>
            await facade.open<TitleDocument>('room-notes', {
                applicationId: ROOM_REF.applicationId,
                workspaceId: ROOM_REF.workspaceId,
                documentType: 'notes',
                documentId: ROOM_REF.groupId,
                scope,
                persist: false,
                tabSync: false,
                replicaId,
                transport: strategy
            })
    };
}

/** The page's message operations: sends go through the real sender, and each subscription is captured in `handlers`. */
function toCapturingMessagesOperations(
    sender: BrowserRallarMessageSender,
    handlers: CapturedHandler[]
): RallarMessagesOperations {
    const capture = (carrier: ALDeliveryCarrier) => <T>(selector: RallarMessageSelectorInput, handler: RallarMessageHandler<T>) => {
        const { typeId } = normalizeRallarMessageSelector(selector);
        const captured: CapturedHandler = {
            carrier,
            typeId,
            // The CRDT transport subscribes each type with the envelope type it decodes; the test hands it that envelope.
            deliver: async (payload) => await handler(toPeerMessage(carrier, typeId ?? '', payload as T))
        };
        handlers.push(captured);
        return () => {
            handlers.splice(handlers.indexOf(captured), 1);
        };
    };
    return {
        ws: { send: async (input) => await sender.sendWs(input, undefined), onMessage: capture('ws') },
        rtc: { send: async (input) => await sender.sendRtc(input, undefined), onMessage: capture('rtc') },
        channel: () => {
            throw new Error('Not a typed channel test');
        },
        room: () => {
            throw new Error('Not a room test');
        },
        readUsage: () => {
            throw new Error('Not a ledger test');
        }
    };
}

/** What a carrier's outbox answers when its storage cannot take the message: a failure a later send can pass. */
function toFailedMessageAdmission(message: ALMessage, detail: string): ALOutboundEnqueueResult {
    return { ...toQueuedMessageAdmission(message), verdict: { kind: 'failed', detail } };
}

/** The CRDT transport reads only the payload, topic and type of what arrives. */
function toPeerMessage<T>(carrier: ALDeliveryCarrier, typeId: string, payload: T): RallarMessage<T> {
    const route = { topicId: RALLAR_CRDT_ROOM_TOPIC_ID, contextId: ROOM_REF.groupId, resourceId: 'peer' };
    return {
        transport: carrier,
        typeId,
        ...route,
        senderId: 'peer-session',
        traceId: 'trace-peer',
        receivedAtEpochMs: 1,
        payload,
        raw: {
            id: { v: 4, msgId: 'peer-message', senderId: 'peer-session', ts: 1, traceId: 'trace-peer' },
            route,
            payload: { typeId, contentType: 'application/json', resource: JSON.stringify(payload) }
        },
        reply: () => Promise.reject(new Error('Not a reply test'))
    };
}
