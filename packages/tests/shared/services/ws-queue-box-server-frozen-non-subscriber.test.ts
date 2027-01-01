import { describe, expect, it, onTestFinished } from 'vitest';

import { isRoomScopedALMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ORDERING_REPORT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { parseALControlMessage, type ALOrderingReportPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type {
    WsCapturedRecipientEligibilityFilter,
    WsCapturedRecipientEligibilityFilters
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import {
    countCopies,
    createReceiptClusterState,
    createReceiptInstanceStores,
    createReceiptOutbox,
    installClock,
    readOriginTerminalReceipt,
    receiverAck,
    roomMessage,
    type ReceiptClock
} from './ws-queue-box-server-receipt-fixture.ts';

import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';

const MSG = 'handed-over-1';
const ORIGIN = 'origin';
const REF = { originPeerId: ORIGIN, msgId: MSG };
const LIFETIME_MS = 30_000;
const SNAPSHOT_VERSION = 7;
/** Connected to the room and subscribed: the route admits it. */
const SUBSCRIBED = 'subscribed';
/** Connected to the room, holding no subscription: the route leaves it out. */
const UNSUBSCRIBED = 'unsubscribed';
/** Frozen in, never connected to the room: the route leaves it out too. */
const NEVER_CONNECTED = 'never-connected';
/** The granted topic the handed-over send publishes on; every other message, its controls included, resolves as usual. */
const ROUTE_TOPIC_ID = 'room.notification';

interface FrozenRowServer {
    readonly service: WsQueueBoxServerService;
    readonly engine: InboxOutboxEngine;
    readonly sockets: Readonly<Record<string, SimulatedWebSocket>>;
    readonly record: ALReceiptRecord;
}

describe('a handed-over room send whose frozen audience holds a session that never subscribes (B6)', () => {
    it('records the connected non-subscriber outside the receipt at the dequeue, so the receipt completes on the subscriber\'s ACK', async () => {
        const clock = installClock();
        const server = await createFrozenRowServer(clock, [SUBSCRIBED, UNSUBSCRIBED]);

        await admitHandedOverSend(server, clock, [SUBSCRIBED, UNSUBSCRIBED]);
        await expect.poll(async () => (await server.record.read(REF)).right?.tally.outsideAudienceRecipientPeerIds).toEqual([UNSUBSCRIBED]);
        await server.service.acceptIncomingMessage(receiverAck({ msgId: MSG, originPeerId: ORIGIN, recipient: SUBSCRIBED, nowMs: clock.nowMs }), SUBSCRIBED);

        await expect.poll(async () => {
            await server.engine.runOnce();
            return readOriginTerminalReceipt([server.sockets[ORIGIN]!], MSG);
        }).toMatchObject({
            phase: 'complete',
            expectedRecipientPeerIds: [SUBSCRIBED, UNSUBSCRIBED],
            confirmedRecipientPeerIds: [SUBSCRIBED],
            outsideAudienceRecipientPeerIds: [UNSUBSCRIBED]
        });
        expect(countCopies(server.sockets[UNSUBSCRIBED]!, MSG)).toBe(0);
    });

    it('keeps a frozen recipient that never connected expected, as RTC does: only a connected session is recorded outside', async () => {
        const clock = installClock();
        const server = await createFrozenRowServer(clock, [SUBSCRIBED, UNSUBSCRIBED]);

        await admitHandedOverSend(server, clock, [SUBSCRIBED, UNSUBSCRIBED, NEVER_CONNECTED]);
        await expect.poll(async () => (await server.record.read(REF)).right?.tally.outsideAudienceRecipientPeerIds).toEqual([UNSUBSCRIBED]);
        await server.service.acceptIncomingMessage(receiverAck({ msgId: MSG, originPeerId: ORIGIN, recipient: SUBSCRIBED, nowMs: clock.nowMs }), SUBSCRIBED);
        await server.engine.runOnce();

        expect((await server.record.read(REF)).right).toMatchObject({
            head: { phase: 'open', opening: { expectedRecipientPeerIds: [SUBSCRIBED, UNSUBSCRIBED, NEVER_CONNECTED] } },
            tally: { confirmedRecipientPeerIds: [SUBSCRIBED], outsideAudienceRecipientPeerIds: [UNSUBSCRIBED], complete: false }
        });
    });

    it('names every frozen recipient the route left out in the ordering report\'s audience and drops', async () => {
        const clock = installClock();
        const server = await createFrozenRowServer(clock, [SUBSCRIBED, UNSUBSCRIBED]);

        await admitHandedOverSend(server, clock, [SUBSCRIBED, UNSUBSCRIBED, NEVER_CONNECTED]);

        await expect.poll(() => readOrderingReports(server.sockets[ORIGIN]!)).toEqual([expect.objectContaining({
            msgId: MSG,
            audiencePeerIds: [SUBSCRIBED, UNSUBSCRIBED, NEVER_CONNECTED],
            droppedPeerIds: [UNSUBSCRIBED, NEVER_CONNECTED]
        })]);
    });

    it('records nobody outside a row whose route decided its audience alone (no granted topic)', async () => {
        const clock = installClock();
        const server = await createFrozenRowServer(clock, [SUBSCRIBED, UNSUBSCRIBED], { requiresFrozenAudience: false });

        await admitHandedOverSend(server, clock, [SUBSCRIBED, UNSUBSCRIBED]);
        await server.engine.runOnce();

        expect((await server.record.read(REF)).right?.tally.outsideAudienceRecipientPeerIds).toEqual([]);
    });
});

/** The origin's RTC leg handed over to WS: its frozen audience, granted, ordered and asking for its report. */
function toHandedOverSend(nowMs: number, frozenRecipientPeerIds: readonly string[]): ALMessage {
    const message = roomMessage({ msgId: MSG, originPeerId: ORIGIN, nowMs, lifetimeMs: LIFETIME_MS });
    if (message.targets?.mode !== 'broadcast' || message.targets.groupRef === undefined) {
        throw new Error('The fixture\'s room message names its room');
    }
    return {
        ...message,
        targets: {
            mode: 'multicast',
            groupRef: message.targets.groupRef,
            recipientPeerIds: frozenRecipientPeerIds,
            snapshotVersion: SNAPSHOT_VERSION,
            granted: true
        },
        ordering: { orderingKey: 'feed', seq: 1, originPriorSeqByRecipient: {}, carrierPriorSeq: 0, reportAudience: true },
        qos: { durability: { algo: 'local-outbox' } }
    };
}

/** The route admits the subscribed session alone, as a granted topic's subscription narrowing does. */
async function admitHandedOverSend(
    server: FrozenRowServer,
    clock: ReceiptClock,
    frozenRecipientPeerIds: readonly string[]
): Promise<void> {
    const admitted = await server.service.acceptIncomingMessage(toHandedOverSend(clock.nowMs, frozenRecipientPeerIds), ORIGIN);
    expect(admitted.right?.kind).toBe('admitted');
    await expect.poll(async () => {
        await server.engine.runOnce();
        return countCopies(server.sockets[SUBSCRIBED]!, MSG);
    }).toBe(1);
}

function readOrderingReports(origin: SimulatedWebSocket): readonly ALOrderingReportPayload[] {
    return origin.sent
        .map((frame) => decodePersistedALMessage(frame))
        .filter((control) => control.payload.typeId === AL_CONTROL_ORDERING_REPORT_TYPE_ID)
        .flatMap((control) => {
            const parsed = parseALControlMessage(control);
            return parsed?.type === 'ordering-report' ? [parsed.payload] : [];
        });
}

/** Every session judged live keeps its place; the room's connected sessions are the ones with a socket. */
function createFilters(connectedPeerIds: readonly string[]): WsCapturedRecipientEligibilityFilters {
    const keepAll: WsCapturedRecipientEligibilityFilter = async ({ candidateSessionIds }) => candidateSessionIds;
    return {
        durable: keepAll,
        local: keepAll,
        socket: keepAll,
        keptCopy: keepAll,
        roomAudience: async ({ candidateSessionIds }) => candidateSessionIds.filter((sessionId) => connectedPeerIds.includes(sessionId))
    };
}

async function createFrozenRowServer(
    clock: ReceiptClock,
    connectedRecipientPeerIds: readonly string[],
    target: { readonly requiresFrozenAudience: boolean; } = { requiresFrozenAudience: true }
): Promise<FrozenRowServer> {
    const nowMs = () => clock.nowMs;
    const outbox = createReceiptOutbox(clock);
    const stores = createReceiptInstanceStores(createReceiptClusterState(nowMs), nowMs);
    const socketServer = new JsonWebSocketServer();
    const sockets: Record<string, SimulatedWebSocket> = {};
    for (const peerId of [ORIGIN, ...connectedRecipientPeerIds]) {
        const socket = new SimulatedWebSocket(`ws://${peerId}`);
        await socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: peerId, socket }));
        sockets[peerId] = socket;
    }
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        ...stores,
        inboundVolatileStores: undefined,
        outbox,
        socket: socketServer,
        name: 'server',
        queueEngine: engine,
        forwardsRoomScopedMessages: false,
        readAuthenticatedConnectionScope: () => ({ scope: { applicationId: 'app', workspaceId: 'workspace' }, expiresAtEpochMs: clock.nowMs + LIFETIME_MS }),
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({
            nowMs,
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), nowMs)
        }),
        capturedRecipientEligibilityFilters: createFilters(connectedRecipientPeerIds),
        receiptObserver: undefined,
        targetResolver: {
            requiresFrozenAudience: (message) => target.requiresFrozenAudience && message.route.topicId === ROUTE_TOPIC_ID,
            resolveGroupRecipients: () => [{ peerId: SUBSCRIBED, connectionId: SUBSCRIBED }]
        }
    });
    service.authorizeInboundMessagesWith({
        sendNacks: true,
        authorize: async (message) =>
            isRoomScopedALMessage(message)
                ? { authorized: true, roomAudience: { recipientPeerIds: [ORIGIN, SUBSCRIBED], snapshotVersion: SNAPSHOT_VERSION } }
                : { authorized: true }
    });
    service.onAnyInboxMessageDo('router', {
        onMessage: async (message) => {
            await service.enqueueOutboxIfAbsent(message, {
                admittedAudience: [ORIGIN, SUBSCRIBED],
                admittedConnectionGenerationIds: undefined,
                recipientScope: undefined
            });
        }
    });
    onTestFinished(async () => {
        await Promise.allSettled([service.dispose(), engine.stop()]);
    });
    return { service, engine, sockets, record: new ALReceiptRecord({ ...stores.receiptRecordStores, nowMs }) };
}
