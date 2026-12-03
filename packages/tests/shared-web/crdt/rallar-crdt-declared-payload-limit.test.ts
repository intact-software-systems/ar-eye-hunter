import { installRallarCrdtWsTopics } from '@shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts';
import {
    RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES
} from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createRallarCrdtMessageTransport } from '@shared-web/browser/crdt/create-rallar-crdt-message-transport.ts';
import type { RallarCrdtDocument } from '@shared-web/browser/crdt/rallar-crdt-contracts.ts';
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
    type RallarCrdtTransportStrategy
} from '@shared/crdt/mod.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { describe, expect, it, onTestFinished } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createBrowserMessageSenderFixture, toQueuedMessageAdmission } from '../messages/browser-message-sender-fixture.ts';
import { requireRefusal, requireUpdate } from './rallar-crdt-test-runtime.ts';

/** The room the sender fixture resolves every room send to. */
const ROOM_REF: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
/** The page's own payload limit, which the sender fixture validates every send against. */
const PAGE_MAX_PAYLOAD_BYTES = 64 * 1024;
/** A register value that takes the update's serialized envelope past 16 KiB and keeps it under 64 KiB. */
const OVERSIZED_TITLE = 'x'.repeat(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES + 1024);
/** The dispatch's refusal detail, which the CRDT transport hands the document as its send's reason. */
const OVERSIZED_DETAIL = 'The payload is over its topic\'s declared limit.';

interface DeclaredLimitFixture {
    openDocument(strategy: RallarCrdtTransportStrategy): Promise<RallarCrdtDocument<TitleDocument>>;
    /** Every message a carrier's outbox admitted, in admission order. */
    readonly admitted: CarrierAdmission[];
    /** What the test changes about the page's carriers between calls. */
    readonly carriers: CarrierConditions;
    /** Hands the page's receive handlers on one carrier a message of one CRDT type, as a peer's would arrive. */
    receive(carrier: ALDeliveryCarrier, typeId: string, payload: object): Promise<void>;
}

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
}

/**
 * The page refuses, at the origin and on every carrier, a CRDT update over the 16 KiB the server's update topic
 * declares, and the document states that refusal to the application: the mutation answers `Left`, the update leaves
 * the pending set and is listed failed for good, while the edit stays in the local document. The ALM limits page and
 * the CRDT guide state the same. The CRDT document sends through the real `createRallarCrdtMessageTransport` over a
 * real `BrowserRallarMessageSender` and `BrowserRallarMessageDispatch`, asking the policy the server's own CRDT topic
 * declarations advertise; only the carriers' outbox admissions are doubles, and they record what reached them.
 */
describe('a CRDT update over the update topic\'s declared limit (A7)', () => {
    it.each<RallarCrdtTransportStrategy>(['ws', 'rtc', 'ws-then-rtc', 'rtc-with-ws-fallback'])(
        'on %s: applyLocal answers Left refused/oversized with the update, which leaves pending and is listed failed for good',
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
            expect(document.pendingUpdates()).toEqual([]);
            expect(document.failedPendingUpdates()).toEqual([
                { update: oversized, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
            ]);
            expect(document.health()).toMatchObject({
                pendingUpdateCount: 0,
                updateLogLag: 0,
                failedPendingUpdateCount: 1,
                lastLiveSendStatus: 'failed',
                lastSyncError: OVERSIZED_DETAIL,
                liveSentUpdateCount: sentBefore
            });

            const small = requireUpdate(await document.applyLocal(toTitleEdit('short')));

            expect(small).toMatchObject({ replicaId: 'replica-a', payload: toTitleEdit('short') });
            expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(toAdmittingCarriers(strategy));
            expect(document.pendingUpdates().map((update) => update.updateId)).toEqual([small.updateId]);
            expect(document.failedPendingUpdates().map((failed) => failed.update.updateId)).toEqual([oversized.updateId]);
            expect(document.health()).toMatchObject({ lastLiveSendStatus: 'sent', failedPendingUpdateCount: 1 });
        }
    );

    it('an update over the page\'s own payload limit is stated the same way, with that limit\'s text', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('rtc-with-ws-fallback');

        const refusal = requireRefusal(await document.applyLocal(toTitleEdit('x'.repeat(PAGE_MAX_PAYLOAD_BYTES))));

        expect(refusal).toMatchObject({ kind: 'refused', reason: 'oversized' });
        expect(document.pendingUpdates()).toEqual([]);
        expect(document.failedPendingUpdates()).toEqual([
            {
                update: refusal.update,
                failedAtEpochMs: expect.any(Number),
                retryable: false,
                reason: `Payload exceeds ${PAGE_MAX_PAYLOAD_BYTES} bytes.`
            }
        ]);
    });

    it('a manual sync after the refusal sends nothing for the refused update', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        await document.applyLocal(toTitleEdit(OVERSIZED_TITLE));

        expect(await document.sync()).toMatchObject({
            status: 'synced',
            sentUpdateCount: 0,
            pendingUpdateCount: 0,
            reason: undefined,
            error: undefined
        });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.health()).toMatchObject({ liveRetriedUpdateCount: 0, failedPendingUpdateCount: 1 });
    });

    it('a peer\'s sync request is answered without the refused update, which stays on this page alone', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        await document.applyLocal(toTitleEdit(OVERSIZED_TITLE));

        await fixture.receive('ws', RALLAR_CRDT_SYNC_REQUEST_TYPE_ID, toPeerSyncRequest(document.ref));

        const responses = fixture.admitted.filter((admission) => admission.typeId === RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID);
        expect(responses.map((admission) => admission.carrier)).toEqual(['ws']);
        expect(JSON.parse(responses[0].resource)).toMatchObject({ updates: [] });
        expect(document.read()).toEqual({ title: OVERSIZED_TITLE });
    });

    it('an update made while no carrier is up answers Right and stays pending; a later sync that the page refuses lists it failed', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        fixture.carriers.live = false;
        const document = await fixture.openDocument('ws');

        const oversized = requireUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        expect(oversized).toMatchObject({ replicaId: 'replica-a', payload: toTitleEdit(OVERSIZED_TITLE) });
        expect(document.pendingUpdates()).toEqual([oversized]);
        expect(document.failedPendingUpdates()).toEqual([]);

        fixture.carriers.live = true;

        // The sync result's type is unchanged: it ends deferred with the refusal's text, and counts nothing pending.
        expect(await document.sync()).toMatchObject({
            status: 'deferred',
            sentUpdateCount: 0,
            pendingUpdateCount: 0,
            reason: OVERSIZED_DETAIL,
            error: undefined
        });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([]);
        expect(document.failedPendingUpdates()).toEqual([
            { update: oversized, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
        ]);
        expect(document.health()).toMatchObject({
            pendingUpdateCount: 0,
            failedPendingUpdateCount: 1,
            liveRetriedUpdateCount: 1
        });
        expect(document.read()).toEqual({ title: OVERSIZED_TITLE });

        // The refused update is not sent a second time.
        await document.sync();
        expect(document.health()).toMatchObject({ liveRetriedUpdateCount: 1 });
    });

    it('a send that fails for a reason that can pass answers Right and stays pending, and a later sync sends it', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        fixture.carriers.storageFailure = 'Storage failed';

        const update = requireUpdate(await document.applyLocal(toTitleEdit('short')));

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

function createDeclaredLimitFixture(wsTopicPolicy: RallarServerWsTopicPolicy): DeclaredLimitFixture {
    const admitted: CarrierAdmission[] = [];
    const handlers: CapturedHandler[] = [];
    const carriers: CarrierConditions = { live: true, storageFailure: undefined };
    const admit = (carrier: ALDeliveryCarrier) => ({
        enqueueOutboxIfAbsent: async (message: ALMessage) => {
            if (carriers.storageFailure !== undefined) {
                return await Promise.resolve(toFailedMessageAdmission(message, carriers.storageFailure));
            }
            const { typeId, resource } = message.payload;
            admitted.push({ carrier, typeId, resource });
            return await Promise.resolve(toQueuedMessageAdmission(message));
        }
    });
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
    const middleware = createDefaultApiMiddlewareTestDouble({
        middleware: { webSocketQueueBox: admit('ws'), rtcRxStreamer: admit('rtc'), wsTopicPolicy }
    });
    const { sender } = createBrowserMessageSenderFixture(PAGE_MAX_PAYLOAD_BYTES, undefined, middleware);
    const messages: RallarMessagesOperations = {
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
    const transport = createRallarCrdtMessageTransport(messages);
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
        receive: async (carrier, typeId, payload) => {
            const selected = handlers.filter((captured) => captured.carrier === carrier && captured.typeId === typeId);
            for (const captured of selected) {
                await captured.deliver(payload);
            }
        },
        openDocument: async (strategy) =>
            await facade.open<TitleDocument>('room-notes', {
                applicationId: ROOM_REF.applicationId,
                workspaceId: ROOM_REF.workspaceId,
                documentType: 'notes',
                documentId: ROOM_REF.groupId,
                scope: { kind: 'room', roomRef: ROOM_REF },
                persist: false,
                tabSync: false,
                replicaId: 'replica-a',
                transport: strategy
            })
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
