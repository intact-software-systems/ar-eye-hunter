import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { isRoomScopedALMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsEvent, ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { settleQueueEngine } from './ws-queue-box-server-receipt-fixture.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { readSentReceipts } from '../../ws-receipted-send-test-controls.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const MSG_ID = 'room-message-1';
const LIFETIME_MS = 30_000;
const ACK_TIMEOUT_MS = 2_000;
const TRACE_ID = 'trace-ws-queue-box-server-terminal-nack-receipt-end';
const SNAPSHOT_VERSION = 7;

interface RelayFixture {
    readonly service: WsQueueBoxServerService;
    readonly engine: InboxOutboxEngine;
    readonly sockets: Readonly<Record<'a' | 'b' | 'c', SimulatedWebSocket>>;
    readonly clock: { nowMs: number; };
    readonly settlements: ALDeliverySettlement[];
    readonly diagnostics: ALOutboundRuntimeDiagnosticsEvent[];
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
}

describe('a session\'s terminal NACK of a relayed, outbox-fanned receiver room send', () => {
    it('records the refusal in the server\'s receipt row and keeps the stored message when one session answers a terminal NACK addressed to the origin', async () => {
        const fixture = await createRelayFixture();
        await relayRoomMessage(fixture);
        const receipt = {
            mode: 'receiver',
            expectedPeerIds: ['b', 'c'],
            ackedPeerIds: [],
            outsideAudiencePeerIds: []
        };
        expect(await readServerReceipt(fixture)).toMatchObject(receipt);

        expect(await fixture.service.acceptIncomingMessage(terminalNack(fixture, 'b'), 'b')).toEqual({
            right: { kind: 'control', handled: false }
        });
        await settleQueueEngine(fixture.engine);

        expect(await readServerReceipt(fixture)).toMatchObject({ ...receipt, refusedPeers: [{ peerId: 'b', reason: 'expired' }] });
        expect((await fixture.stores.admissionStore.readStoredMessage(MSG_ID))?.ended).toBe(false);
        expect(readControlAdmissions(fixture)).toEqual([['nack-b', 'committed', 'none']]);
        expect(readReceiptFacts(fixture)).toEqual([
            expect.objectContaining({ kind: 'acknowledgement', unconfirmedRecipientPeerIds: ['c'], complete: false })
        ]);
    });

    it('ends the server\'s receipt row hop-refused at the second session\'s terminal NACK when both refuse', async () => {
        const fixture = await createRelayFixture();
        await relayRoomMessage(fixture);
        await fixture.service.acceptIncomingMessage(terminalNack(fixture, 'b'), 'b');
        await settleQueueEngine(fixture.engine);

        expect(await fixture.service.acceptIncomingMessage(terminalNack(fixture, 'c'), 'c')).toEqual({
            right: { kind: 'control', handled: false }
        });
        await settleQueueEngine(fixture.engine);

        expect(await readServerReceipt(fixture)).toMatchObject({
            refusedPeers: [{ peerId: 'b', reason: 'expired' }, { peerId: 'c', reason: 'expired' }]
        });
        expect((await fixture.stores.admissionStore.readStoredMessage(MSG_ID))?.ended).toBe(true);
        expect(readControlAdmissions(fixture)).toEqual([['nack-b', 'committed', 'none'], ['nack-c', 'committed', 'none']]);
        const common = { msgId: MSG_ID, traceId: TRACE_ID, carrier: 'ws', atMs: expect.any(Number), lane: 'durable' };
        expect(readReceiptFacts(fixture).slice(1)).toEqual([
            {
                ...common,
                kind: 'acknowledgement',
                mode: 'receiver',
                confirmedHopPeerIds: [],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: ['b', 'c'],
                confirmedRecipientPeerIds: [],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: ['b', 'c'],
                outsideAudienceRecipientPeerIds: [],
                complete: false
            },
            {
                ...common,
                kind: 'receipt-exhausted',
                mode: 'receiver',
                confirmedPeerIds: [],
                refusedPeerIds: ['b', 'c'],
                unconfirmedPeerIds: [],
                outsideAudiencePeerIds: [],
                cause: 'hop-refused',
                refusals: [{ peerId: 'b', reason: 'expired' }, { peerId: 'c', reason: 'expired' }],
                detail: 'Hops b and c refused the message: b expired, c expired.'
            }
        ]);
    });

    it('retransmits to both sessions at the ACK timeout when neither answered', async () => {
        const fixture = await createRelayFixture();
        await relayRoomMessage(fixture);

        await runPastAckTimeout(fixture);

        await expect.poll(() => [readCopies(fixture.sockets.b), readCopies(fixture.sockets.c)]).toEqual([2, 2]);
    });

    it('retransmits to the other session alone at the ACK timeout once one answered a terminal NACK', async () => {
        const fixture = await createRelayFixture();
        await relayRoomMessage(fixture);
        await fixture.service.acceptIncomingMessage(terminalNack(fixture, 'b'), 'b');
        await settleQueueEngine(fixture.engine);

        await runPastAckTimeout(fixture);

        await expect.poll(() => [readCopies(fixture.sockets.b), readCopies(fixture.sockets.c)]).toEqual([1, 2]);
    });

    it('tells the origin nothing of the refusal, counts the other session\'s later ACK, and times its receipt out at the deadline', async () => {
        const fixture = await createRelayFixture();
        await relayRoomMessage(fixture);
        await fixture.service.acceptIncomingMessage(terminalNack(fixture, 'b'), 'b');
        await settleQueueEngine(fixture.engine);
        expect(readOriginFrameTypes(fixture)).toEqual(['al.control.receipt.v1']);

        expect(await fixture.service.acceptIncomingMessage(receiverAck(fixture, 'c'), 'c')).toEqual({
            right: { kind: 'control', handled: false }
        });
        await settleQueueEngine(fixture.engine);
        expect(readSentReceipts(fixture.sockets.a).map((receipt) => receipt.phase)).toEqual(['admitted']);
        fixture.clock.nowMs += LIFETIME_MS;
        await runEnginePasses(fixture);

        await expect.poll(() => readSentReceipts(fixture.sockets.a)).toEqual([
            {
                msgId: MSG_ID,
                originPeerId: 'a',
                expectedRecipientPeerIds: ['b', 'c'],
                confirmedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                snapshotVersion: SNAPSHOT_VERSION,
                phase: 'admitted',
                observedAtEpochMs: expect.any(Number)
            },
            {
                msgId: MSG_ID,
                originPeerId: 'a',
                expectedRecipientPeerIds: ['b', 'c'],
                confirmedRecipientPeerIds: ['c'],
                outsideAudienceRecipientPeerIds: [],
                snapshotVersion: SNAPSHOT_VERSION,
                phase: 'timed-out',
                observedAtEpochMs: expect.any(Number)
            }
        ]);
        expect(readOriginFrameTypes(fixture)).toEqual(['al.control.receipt.v1', 'al.control.receipt.v1']);
        expect(fixture.diagnostics.filter((event) => event.kind === 'control-admission' && event.msgId === 'ack-c')).toEqual([]);
    });
});

async function createRelayFixture(): Promise<RelayFixture> {
    const clock = { nowMs: Date.now() };
    vi.spyOn(Date, 'now').mockImplementation(() => clock.nowMs);
    vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.fromEpochMilliseconds(clock.nowMs));
    const nowMs = () => clock.nowMs;
    const socketServer = new JsonWebSocketServer();
    const sockets = { a: new SimulatedWebSocket('ws://a'), b: new SimulatedWebSocket('ws://b'), c: new SimulatedWebSocket('ws://c') };
    for (const [peerId, socket] of Object.entries(sockets)) {
        await socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: peerId, socket }));
    }
    const engine = new InboxOutboxEngine();
    engine.start();
    const outbox = new InMemoryQueueBox(new Map(), () => Temporal.Instant.fromEpochMilliseconds(clock.nowMs));
    const settlements: ALDeliverySettlement[] = [];
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const stores = createDefaultInMemoryALOutboundRuntimeStores({
        nowMs,
        decodePrepared: decodeWsQueueBoxServerPreparedMessage,
        outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), nowMs)
    });
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox,
        socket: socketServer,
        readAuthenticatedConnectionScope: (connection) =>
            socketServer.connections.get(connection.id) === connection
                ? { scope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId }, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        name: 'server',
        queueEngine: engine,
        forwardsRoomScopedMessages: false,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveBroadcastRecipients: () => [...socketServer.connections.keys()].map((peerId) => ({ peerId, connectionId: peerId }))
        },
        outboundStores: stores,
        outboundSettlements: (settlement) => settlements.push(settlement),
        outboundDiagnostics: (event) => diagnostics.push(event)
    });
    service.authorizeInboundMessagesWith({
        sendNacks: true,
        authorize: async (message) =>
            isRoomScopedALMessage(message)
                ? { authorized: true, roomAudience: { recipientPeerIds: ['a', 'b', 'c'], snapshotVersion: SNAPSHOT_VERSION } }
                : { authorized: true }
    });
    service.onAnyInboxMessageDo('router', {
        onMessage: async (message) => {
            await service.enqueueOutboxIfAbsent(message, {
                admittedAudience: ['b', 'c'],
                admittedConnectionGenerationIds: undefined,
                recipientScope: undefined
            });
        }
    });
    onTestFinished(async () => {
        await service.dispose();
        await engine.stop();
        vi.restoreAllMocks();
    });
    return { service, engine, sockets, clock, settlements, diagnostics, stores };
}

function roomMessage(nowMs: number): ALMessage {
    return {
        id: { v: 4, msgId: MSG_ID, ts: nowMs, senderId: 'a', traceId: TRACE_ID },
        route: { topicId: 'room.notification', resourceId: 'resource', contextId: ROOM.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
        constraints: { expiresAtMs: nowMs + LIFETIME_MS },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' }
    };
}

function terminalNack(fixture: RelayFixture, recipient: 'b' | 'c'): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${recipient}`, senderId: recipient, ts: fixture.clock.nowMs, traceId: TRACE_ID },
        toTestALNackPayload({
            msgId: MSG_ID,
            fromPeerId: recipient,
            toPeerId: 'a',
            logicalRecipientPeerId: recipient,
            reason: 'expired',
            observedAtEpochMs: fixture.clock.nowMs
        })
    );
}

function receiverAck(fixture: RelayFixture, recipient: 'b' | 'c'): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${recipient}`, senderId: recipient, ts: fixture.clock.nowMs, traceId: TRACE_ID },
        toTestALAckPayload({
            ackedMsgId: MSG_ID,
            fromPeerId: recipient,
            toPeerId: 'a',
            originPeerId: 'a',
            logicalRecipientPeerId: recipient,
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: fixture.clock.nowMs
        })
    );
}

function readCopies(socket: SimulatedWebSocket): number {
    return socket.sent.filter((frame) => decodePersistedALMessage(frame).id.msgId === MSG_ID).length;
}

/** `a`'s receiver room send, admitted and fanned out through the server's own outbound row to `b` and `c`. */
async function relayRoomMessage(fixture: RelayFixture): Promise<void> {
    expect((await fixture.service.acceptIncomingMessage(roomMessage(fixture.clock.nowMs), 'a')).right?.kind).toBe('admitted');
    await expect.poll(() => [readCopies(fixture.sockets.b), readCopies(fixture.sockets.c)]).toEqual([1, 1]);
}

/** The server's own pending row for the relayed send, which it keys by the send's origin. */
async function readServerReceipt(fixture: RelayFixture) {
    return await fixture.stores.admissionStore.readPendingAck({ originPeerId: 'a', msgId: MSG_ID });
}

async function runPastAckTimeout(fixture: RelayFixture): Promise<void> {
    fixture.clock.nowMs += ACK_TIMEOUT_MS + 1_000;
    await runEnginePasses(fixture);
}

async function runEnginePasses(fixture: RelayFixture): Promise<void> {
    for (let pass = 0; pass < 12; pass += 1) {
        await fixture.engine.executeOnce();
    }
    await settleQueueEngine(fixture.engine);
}

function readControlAdmissions(fixture: RelayFixture): readonly (readonly string[])[] {
    return fixture.diagnostics.flatMap((event) => event.kind === 'control-admission' ? [[event.msgId, event.outcome, event.reason]] : []);
}

function readReceiptFacts(fixture: RelayFixture): readonly ALDeliverySettlement[] {
    return fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement' || settlement.kind === 'receipt-exhausted');
}

function readOriginFrameTypes(fixture: RelayFixture): readonly string[] {
    return fixture.sockets.a.sent.map((frame) => decodePersistedALMessage(frame).payload.typeId);
}
