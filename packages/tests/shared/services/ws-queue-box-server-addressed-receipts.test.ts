import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { isRoomScopedALMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_CONTROL_ACK_TYPE_ID,
    AL_CONTROL_NACK_TYPE_ID,
    AL_CONTROL_RECEIPT_TYPE_ID
} from '@shared/al-contracts/al-control-type-ids.ts';
import {
    decodeALAckPayload,
    decodeALNackPayload,
    decodeALReceiptPayload
} from '@shared/al-contracts/al-control-value-codec.ts';
import {
    decodeALControlMessage,
    newALAckControlMessage,
    type ALAckPayload,
    type ALNackPayload,
    type ALParsedControlMessage,
    type ALReceiptPayload
} from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WsQueueBoxServerLiveDelivery } from '@shared/services/ws-queue-box-server/ws-queue-box-server-live-delivery.ts';
import { WsQueueBoxServerReceiptAggregation } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import {
    ConnectionContext,
    JsonWebSocketServer
} from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';

const SERVER_ID = 'server';
const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const ROOM = { ...SCOPE, groupId: 'room-1' };
/** The sessions the room's authority admits; `c` is connected but not a member. */
const ROOM_SESSIONS: readonly string[] = ['a', 'b'];

interface AddressedRoom {
    sessionIds: readonly string[];
    read(): readonly string[];
}

interface AddressedFixture {
    /** The sessions the room's authorizer admits, read once for each message. */
    readonly room: AddressedRoom;
    readonly service: WsQueueBoxServerService;
    readonly engine: InboxOutboxEngine;
    readonly sockets: Readonly<Record<'a' | 'b' | 'c', SimulatedWebSocket>>;
    /** Every message the stub router took from the service's inbox. */
    readonly routed: ALMessage[];
}

interface RoomUnicastInput {
    readonly msgId: string;
    readonly toPeerId: string;
    readonly ack: 'receiver' | 'none';
    readonly qos?: ALMessage['qos'];
}

/** The sessions a room broadcast states, and the ones it skips. */
type RoomList = Pick<Extract<ALMessage['targets'], { mode: 'broadcast'; }>, 'recipientPeerIds' | 'exceptPeerIds'>;

describe('WS server receipts for addressed sends', () => {
    afterEach(() => vi.restoreAllMocks());

    it('delivers a room unicast to its addressee through the router and answers the origin with the addressee alone', async () => {
        const fixture = await createAddressedFixture();

        const admitted = await fixture.service.acceptIncomingMessage(
            roomUnicast({ msgId: 'to-b', toPeerId: 'b', ack: 'receiver' }),
            'a'
        );

        expect(admitted.right?.kind).toBe('admitted');
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readReceipts(fixture.sockets.a).map((
                receipt
            ) => [receipt.phase, receipt.expectedRecipientPeerIds]);
        }).toEqual([['admitted', ['b']]]);
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readFrames(fixture.sockets.b).map((message) => message.id.msgId);
        }).toEqual(['to-b']);
        expect(fixture.routed.map((message) => message.id.msgId)).toEqual(['to-b']);
        expect(readFrames(fixture.sockets.c)).toEqual([]);
    });

    it('completes the one-member receipt on the addressee\'s own ACK', async () => {
        const fixture = await createAddressedFixture();
        await fixture.service.acceptIncomingMessage(roomUnicast({ msgId: 'to-b', toPeerId: 'b', ack: 'receiver' }), 'a');
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readFrames(fixture.sockets.b).length;
        }).toBe(1);

        const counted = await fixture.service.acceptIncomingMessage(addresseeAck('to-b', 'b'), 'b');

        expect(counted.left).toBeUndefined();
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readReceipts(fixture.sockets.a).map((
                receipt
            ) => [receipt.phase, receipt.confirmedRecipientPeerIds]);
        }).toEqual([['admitted', []], ['complete', ['b']]]);
    });

    it('answers a duplicate of an admitted room unicast with admitted again, naming its addressee alone', async () => {
        const fixture = await createAddressedFixture();
        const toB = roomUnicast({ msgId: 'to-b', toPeerId: 'b', ack: 'receiver' });
        await fixture.service.acceptIncomingMessage(toB, 'a');
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readFrames(fixture.sockets.b).length;
        }).toBe(1);

        const again = await fixture.service.acceptIncomingMessage(toB, 'a');

        expect(again.right?.kind).toBe('duplicate');
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readReceipts(fixture.sockets.a).map((receipt) => [receipt.phase, receipt.expectedRecipientPeerIds]);
        }).toEqual([['admitted', ['b']], ['admitted', ['b']]]);
        expect(readReceipts(fixture.sockets.b)).toEqual([]);
        expect(readReceipts(fixture.sockets.c)).toEqual([]);
        expect(readFrames(fixture.sockets.b).map((message) => message.id.msgId)).toEqual(['to-b']);
        expect(fixture.routed.map((message) => message.id.msgId)).toEqual(['to-b']);
    });

    it('answers the admitted and the complete receipt under the trace of the message they answer', async () => {
        const fixture = await createAddressedFixture();
        await fixture.service.acceptIncomingMessage(roomUnicast({ msgId: 'to-b', toPeerId: 'b', ack: 'receiver' }), 'a');
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readFrames(fixture.sockets.b).length;
        }).toBe(1);

        await fixture.service.acceptIncomingMessage(addresseeAck('to-b', 'b'), 'b');

        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readMessages(fixture.sockets.a)
                .filter((message) => message.payload.typeId === AL_CONTROL_RECEIPT_TYPE_ID)
                .map((message) => message.id.traceId);
        }).toEqual(['trace-to-b', 'trace-to-b']);
    });

    it('refuses a room unicast to a session outside the admitted audience before admission, with a NACK', async () => {
        const fixture = await createAddressedFixture();

        const refused = await fixture.service.acceptIncomingMessage(
            roomUnicast({ msgId: 'to-c', toPeerId: 'c', ack: 'receiver' }),
            'a'
        );

        expect(refused.left).toEqual({
            code: 'unauthorized',
            message: 'AL unicast to-c addresses c, who is not in the audience its room admitted'
        });
        expect(readNacks(fixture.sockets.a).map((nack) => [nack.msgId, nack.reason])).toEqual([[
            'to-c',
            'unauthorized'
        ]]);
        expect(
            readMessages(fixture.sockets.a)
                .filter((message) => message.payload.typeId === AL_CONTROL_NACK_TYPE_ID)
                .map((message) => message.id.traceId)
        ).toEqual(['trace-to-c']);
        await fixture.engine.runOnce();
        expect(fixture.routed).toEqual([]);
        expect(readReceipts(fixture.sockets.a)).toEqual([]);
        expect(readFrames(fixture.sockets.c)).toEqual([]);
    });

    it('refuses a room unicast to its own sender before admission, with a NACK, though the admitted audience holds it', async () => {
        const fixture = await createAddressedFixture();

        const refused = await fixture.service.acceptIncomingMessage(
            roomUnicast({ msgId: 'to-a', toPeerId: 'a', ack: 'receiver' }),
            'a'
        );

        expect(refused.left).toEqual({
            code: 'unauthorized',
            message: 'AL unicast to-a addresses a, who is not in the audience its room admitted'
        });
        expect(readNacks(fixture.sockets.a).map((nack) => [nack.msgId, nack.reason])).toEqual([['to-a', 'unauthorized']]);
        await fixture.engine.runOnce();
        expect(fixture.routed).toEqual([]);
        expect(readReceipts(fixture.sockets.a)).toEqual([]);
        expect(readFrames(fixture.sockets.a)).toEqual([]);
    });

    it('follows the authorizer NACK policy when refusing an out-of-audience addressee', async () => {
        const fixture = await createAddressedFixture(false);

        const refused = await fixture.service.acceptIncomingMessage(
            roomUnicast({ msgId: 'to-c', toPeerId: 'c', ack: 'receiver' }),
            'a'
        );

        expect(refused.left).toEqual({
            code: 'unauthorized',
            message: 'AL unicast to-c addresses c, who is not in the audience its room admitted'
        });
        expect(readNacks(fixture.sockets.a)).toEqual([]);
        await fixture.engine.runOnce();
        expect(fixture.routed).toEqual([]);
    });

    it('keeps its own ACK for a receiver unicast addressed to itself and opens no aggregate', async () => {
        const fixture = await createAddressedFixture();

        const admitted = await fixture.service.acceptIncomingMessage(
            roomUnicast({ msgId: 'to-server', toPeerId: SERVER_ID, ack: 'receiver' }),
            'a'
        );

        expect(admitted.right?.kind).toBe('admitted');
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readAcks(fixture.sockets.a).map((
                ack
            ) => [ack.ackedMsgId, ack.fromPeerId, ack.logicalRecipientPeerId]);
        }).toEqual([['to-server', SERVER_ID, SERVER_ID]]);
        expect(readReceipts(fixture.sockets.a)).toEqual([]);
        expect(fixture.routed.map((message) => message.id.msgId)).toEqual(['to-server']);
    });

    it.each<{ name: string; list: RoomList; }>([
        { name: 'the sender alone', list: { recipientPeerIds: ['a'] } },
        { name: 'absent sessions alone', list: { recipientPeerIds: ['c', 'd'] } },
        { name: 'absent, skipped and the sender\'s own session', list: { recipientPeerIds: ['a', 'b', 'c'], exceptPeerIds: ['b'] } },
        { name: 'the server, which it skips', list: { recipientPeerIds: [SERVER_ID, 'c'], exceptPeerIds: [SERVER_ID] } }
    ])('refuses each copy of a receipted list of $name with a NACK, hands it to no handler and opens no receipt (D1433)', async ({ list }) => {
        const fixture = await createAddressedFixture();
        const listed = roomList('listed', list, 'receiver');

        const refused = [await fixture.service.acceptIncomingMessage(listed, 'a'), await fixture.service.acceptIncomingMessage(listed, 'a')];
        await fixture.engine.runOnce();

        const rejection = { code: 'unauthorized', message: 'AL list send listed names no session of the audience its room admitted' };
        expect(refused.map(({ left }) => left)).toEqual([rejection, rejection]);
        expect(readNacks(fixture.sockets.a).map((nack) => [nack.msgId, nack.reason])).toEqual([
            ['listed', 'unauthorized'],
            ['listed', 'unauthorized']
        ]);
        expect(fixture.routed).toEqual([]);
        expect(readReceipts(fixture.sockets.a)).toEqual([]);
    });

    // Pins a report that reaches a session beside the list's origin, or names one (D1433).
    it('reports a refused ordered list to its origin alone, naming nobody, and only when the copy asks for the report (D1433)', async () => {
        const fixture = await createAddressedFixture();
        const ordering = { orderingKey: 'conversation', seq: 2 };
        const list = { recipientPeerIds: ['c', 'gone'] };

        await fixture.service.acceptIncomingMessage({ ...roomList('unasked', list, 'receiver'), ordering }, 'a');
        const unasked = readControls(fixture.sockets.a);
        await fixture.service.acceptIncomingMessage(
            { ...roomList('asked', list, 'receiver'), ordering: { ...ordering, originPriorSeqByRecipient: {}, carrierPriorSeq: 1, reportAudience: true } },
            'a'
        );
        await fixture.engine.runOnce();

        expect(unasked.map(({ type }) => type)).toEqual(['nack']);
        expect(readControls(fixture.sockets.a).slice(1)).toEqual([
            expect.objectContaining({ type: 'nack' }),
            {
                type: 'ordering-report',
                payload: {
                    msgId: 'asked',
                    originPeerId: 'a',
                    ...ordering,
                    audiencePeerIds: [],
                    droppedPeerIds: [],
                    observedAtEpochMs: expect.any(Number)
                }
            }
        ]);
        expect([fixture.sockets.b.sent, fixture.sockets.c.sent]).toEqual([[], []]);
    });

    // Pins a report that cannot be sent undoing the refusal, whose NACK already left (D1433).
    it('refuses an ordered list although its ordering report cannot be sent (D1433)', async () => {
        const fixture = await createAddressedFixture();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { prototype } = WsQueueBoxServerLiveDelivery;
        const send = prototype.sendToResolvedPeer;
        vi.spyOn(prototype, 'sendToResolvedPeer').mockImplementation(function (this: WsQueueBoxServerLiveDelivery, input) {
            if (decodeALControlMessage(input.message).right?.type === 'ordering-report') {
                throw new Error('socket lost');
            }
            return send.call(this, input);
        });

        const refused = await fixture.service.acceptIncomingMessage(
            {
                ...roomList('asked', { recipientPeerIds: ['c'] }, 'receiver'),
                ordering: { orderingKey: 'conversation', seq: 2, originPriorSeqByRecipient: {}, carrierPriorSeq: 1, reportAudience: true }
            },
            'a'
        );

        expect(refused.left?.code).toBe('unauthorized');
        expect(readNacks(fixture.sockets.a).map(({ msgId }) => msgId)).toEqual(['asked']);
        expect(warn).toHaveBeenCalledWith('The ordering report of asked was not sent: Error: socket lost');
    });

    it('refuses a list in silence where the authorizer sends no NACK, as it refuses a unicast (D1433)', async () => {
        const fixture = await createAddressedFixture(false);

        const refused = await fixture.service.acceptIncomingMessage(roomList('listed', { recipientPeerIds: ['c'] }, 'receiver'), 'a');

        expect(refused.left?.code).toBe('unauthorized');
        expect(readNacks(fixture.sockets.a)).toEqual([]);
    });

    it('charges a flood of lists that name nobody as it charges room sends, and reads for none past the gate (D1433)', async () => {
        freezeClock();
        const reads = vi.spyOn(WsQueueBoxServerReceiptAggregation.prototype, 'readReceiptView');
        const lists = await readFloodOutcomes({ recipientPeerIds: ['c'] });
        const readsForLists = reads.mock.calls.length;
        const roomSends = await readFloodOutcomes({ exceptPeerIds: ['b'] });

        const taken = roomSends.filter((outcome) => outcome === 'admitted').length;
        expect(lists).toEqual(roomSends.map((outcome) => outcome === 'admitted' ? 'unauthorized' : outcome));
        expect(new Set(roomSends)).toEqual(new Set(['admitted', 'capacity']));
        expect(readsForLists).toBe(taken);
    });

    it('spends one send and one track token on a refused list, and neither twice (D1433)', async () => {
        freezeClock();
        const offerAll = async (messages: readonly ALMessage[]): Promise<number> => {
            const { service } = await createAddressedFixture();
            const kinds: (string | undefined)[] = [];
            for (const message of messages) {
                kinds.push((await service.acceptIncomingMessage(message, 'a')).left?.code);
            }
            return kinds.filter((code) => code !== 'capacity').length;
        };
        const plain = (list: RoomList, count: number): readonly ALMessage[] =>
            Array.from({ length: count }, (...[, index]) => roomList(`${JSON.stringify(list)}-${index}`, list, 'receiver'));
        const conversation = (list: RoomList, count: number): readonly ALMessage[] =>
            plain(list, count).map((message, index) => ({ ...message, ordering: { orderingKey: 'conversation', seq: index + 1 } }));
        const nobody = { recipientPeerIds: ['c'] };

        const mixed = await offerAll([...plain(nobody, 20), ...plain({}, 100)]);
        const whole = await offerAll(plain({}, 120));
        const mixedTrack = await offerAll([...conversation(nobody, 2), ...conversation({}, 10).slice(2)]);
        const wholeTrack = await offerAll(conversation({}, 10));

        expect([mixed, mixedTrack]).toEqual([whole, wholeTrack]);
    });

    it.each<{ name: string; before: readonly string[]; after: readonly string[]; outcome: string; routed: readonly string[]; }>([
        { name: 'empties', before: ['a', 'b'], after: ['a'], outcome: 'admitted', routed: ['listed'] },
        { name: 'fills', before: ['a'], after: ['a', 'b'], outcome: 'unauthorized', routed: [] }
    ])('holds a list to the room its authorizer read when the room $name before the write (D1433)', async ({ before, after, outcome, routed }) => {
        const fixture = await createAddressedFixture();
        fixture.room.sessionIds = before;
        const judged = vi.spyOn(fixture.room, 'read').mockImplementationOnce(() => {
            fixture.room.sessionIds = after;
            return before;
        });

        const accepted = await fixture.service.acceptIncomingMessage(roomList('listed', { recipientPeerIds: ['b'] }, 'receiver'), 'a');
        await fixture.engine.runOnce();

        expect(accepted.right?.kind ?? accepted.left?.code).toBe(outcome);
        expect(fixture.routed.map(({ id }) => id.msgId)).toEqual(routed);
        expect(judged).toHaveBeenCalled();
    });

    it.each<{ name: string; message: () => ALMessage; expected: readonly string[]; }>([
        { name: 'a list with one session there', message: () => roomList('kept', { recipientPeerIds: ['a', 'b', 'c'] }, 'receiver'), expected: ['b'] },
        { name: 'a list that names the server', message: () => roomList('kept', { recipientPeerIds: [SERVER_ID] }, 'receiver'), expected: [] },
        { name: 'a whole room with everyone else skipped', message: () => roomList('kept', { exceptPeerIds: ['b'] }, 'receiver'), expected: [] },
        {
            name: 'an audience an RTC leg froze to nobody',
            message: () => ({
                ...roomList('kept', {}, 'receiver'),
                targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: [], snapshotVersion: 2 }
            }),
            expected: []
        },
        {
            name: 'an audience an RTC leg froze to sessions that left since',
            message: () => ({
                ...roomList('kept', {}, 'receiver'),
                targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['c'], snapshotVersion: 2 }
            }),
            expected: ['c']
        }
    ])('admits a receipted room send of $name, expecting $expected (D1433)', async ({ message, expected }) => {
        const fixture = await createAddressedFixture();

        const admitted = await fixture.service.acceptIncomingMessage(message(), 'a');

        expect(admitted.right?.kind).toBe('admitted');
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readReceipts(fixture.sockets.a).find(({ phase }) => phase === 'admitted')?.expectedRecipientPeerIds;
        }).toEqual(expected);
        expect(readNacks(fixture.sockets.a)).toEqual([]);
    });

    it('admits a list of absent sessions that asks no receipt (D1433)', async () => {
        const fixture = await createAddressedFixture();

        const admitted = await fixture.service.acceptIncomingMessage(roomList('unreceipted', { recipientPeerIds: ['c'] }, 'none'), 'a');

        expect(admitted.right?.kind).toBe('admitted');
        expect(readNacks(fixture.sockets.a)).toEqual([]);
    });

    it('acknowledges a hop room unicast to another session itself, as the origin\'s one hop', async () => {
        const fixture = await createAddressedFixture();

        await fixture.service.acceptIncomingMessage(
            roomUnicast({ msgId: 'hop-to-b', toPeerId: 'b', ack: 'none', qos: { ack: { algo: 'hop' } } }),
            'a'
        );

        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readAcks(fixture.sockets.a).map((ack) => [ack.ackedMsgId, ack.fromPeerId]);
        }).toEqual([['hop-to-b', SERVER_ID]]);
        expect(readFrames(fixture.sockets.b).map((message) => message.id.msgId)).toEqual([
            'hop-to-b'
        ]);
    });

    it('acknowledges a subtree room send itself: the router owns the fanout, so no subtree is waited for', async () => {
        const fixture = await createAddressedFixture();
        const roomSend: ALMessage = {
            ...roomUnicast({ msgId: 'subtree-room', toPeerId: 'b', ack: 'none' }),
            targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
            delivery: { reliability: 'at-least-once', ack: 'none' },
            qos: { ack: { algo: 'subtree' } }
        };

        await fixture.service.acceptIncomingMessage(roomSend, 'a');

        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readAcks(fixture.sockets.a).map((ack) => [ack.ackedMsgId, ack.fromPeerId]);
        }).toEqual([['subtree-room', SERVER_ID]]);
    });

    it('aggregates a handed-over message over the audience its RTC leg froze, so a leaver reads unconfirmed', async () => {
        const fixture = await createAddressedFixture();
        const handedOver: ALMessage = {
            ...roomUnicast({ msgId: 'frozen-1', toPeerId: 'b', ack: 'receiver' }),
            targets: {
                mode: 'multicast',
                groupRef: ROOM,
                recipientPeerIds: ['b', 'd'],
                snapshotVersion: 2
            }
        };

        await fixture.service.acceptIncomingMessage(handedOver, 'a');

        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readReceipts(fixture.sockets.a).map((receipt) => receipt.expectedRecipientPeerIds);
        }).toEqual([['b', 'd']]);
    });
});

async function createAddressedFixture(sendNacks = true): Promise<AddressedFixture> {
    const socketServer = new JsonWebSocketServer();
    const sockets = {
        a: new SimulatedWebSocket('ws://a'),
        b: new SimulatedWebSocket('ws://b'),
        c: new SimulatedWebSocket('ws://c')
    };
    for (const [peerId, socket] of Object.entries(sockets)) {
        await socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: peerId, socket }));
    }
    const recipients = () => [...socketServer.connections.keys()].map((peerId) => ({ peerId, connectionId: peerId }));
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket: socketServer,
        name: SERVER_ID,
        queueEngine: engine,
        forwardsRoomScopedMessages: false,
        readAuthenticatedConnectionScope: (connection) =>
            socketServer.connections.get(connection.id) === connection
                ? { scope: SCOPE, expiresAtEpochMs: Date.now() + 60_000 }
                : undefined,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: (peerId) => recipients().filter((recipient) => recipient.peerId === peerId),
            resolveBroadcastRecipients: recipients
        }
    });
    const room: AddressedRoom = {
        sessionIds: ROOM_SESSIONS,
        read: () => room.sessionIds
    };
    service.authorizeInboundMessagesWith({
        sendNacks,
        authorize: async (message) =>
            isRoomScopedALMessage(message)
                ? {
                    authorized: true,
                    roomAudience: { recipientPeerIds: room.read(), snapshotVersion: 3 }
                }
                : { authorized: true }
    });
    const routed: ALMessage[] = [];
    // The router's live fanout for a unicast: the addressee, narrowed to the admitted audience.
    service.onAnyInboxMessageDo('router', {
        onMessage: async (message) => {
            routed.push(message);
            if (message.targets?.mode === 'unicast' && message.targets.toPeerId !== SERVER_ID) {
                service.sendToTargetsWithResult({
                    message,
                    sentPositions: null,
                    recipientSessionIds: [message.targets.toPeerId],
                    admittedPeerIds: ROOM_SESSIONS,
                    inboundScope: SCOPE
                });
            }
        }
    });
    onTestFinished(() => service.dispose());
    return { service, engine, sockets, routed, room };
}

function roomUnicast(input: RoomUnicastInput): ALMessage {
    const { msgId, toPeerId, ack, qos } = input;
    const nowMs = Date.now();
    return {
        id: { v: 4, msgId, ts: nowMs, senderId: 'a', traceId: `trace-${msgId}` },
        route: { topicId: 'room.command', resourceId: msgId, contextId: ROOM.groupId },
        targets: { mode: 'unicast', toPeerId, groupRef: ROOM },
        constraints: { expiresAtMs: nowMs + 30_000 },
        delivery: { reliability: 'at-least-once', ack },
        ...(qos === undefined ? {} : { qos }),
        payload: { typeId: 'command.v1', contentType: 'application/json', resource: '{}' }
    };
}

/** The gate refills with time, so what a test compares is offered in one instant. */
function freezeClock(): void {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
}

/** What the ingress answers each of 200 sends of one sender, offered at once. */
async function readFloodOutcomes(list: RoomList): Promise<readonly string[]> {
    const fixture = await createAddressedFixture();
    const outcomes: string[] = [];
    for (let index = 0; index < 200; index += 1) {
        const accepted = await fixture.service.acceptIncomingMessage(roomList(`flood-${index}`, list, 'receiver'), 'a');
        outcomes.push(accepted.right?.kind ?? accepted.left!.code);
    }
    return outcomes;
}

function roomList(msgId: string, list: RoomList, ack: 'receiver' | 'none'): ALMessage {
    return {
        ...roomUnicast({ msgId, toPeerId: 'b', ack }),
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM, ...list }
    };
}

function addresseeAck(ackedMsgId: string, recipient: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${ackedMsgId}-${recipient}`, senderId: recipient, ts: Date.now(), traceId: 'trace-ws-queue-box-server-addressed-receipts' },
        toTestALAckPayload({
            ackedMsgId,
            fromPeerId: recipient,
            toPeerId: 'a',
            originPeerId: 'a',
            logicalRecipientPeerId: recipient,
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: Date.now()
        })
    );
}

function readMessages(socket: SimulatedWebSocket): readonly ALMessage[] {
    return socket.sent.map((frame) => decodePersistedALMessage(frame));
}

function readControls(socket: SimulatedWebSocket): readonly ALParsedControlMessage[] {
    return readMessages(socket).flatMap((message) => decodeALControlMessage(message).right ?? []);
}

function readFrames(socket: SimulatedWebSocket): readonly ALMessage[] {
    return readMessages(socket).filter((message) => !message.payload.typeId.startsWith('al.control.'));
}

function readReceipts(socket: SimulatedWebSocket): readonly ALReceiptPayload[] {
    return readMessages(socket)
        .filter((message) => message.payload.typeId === AL_CONTROL_RECEIPT_TYPE_ID)
        .map((message) => decodeALReceiptPayload(JSON.parse(message.payload.resource)));
}

function readAcks(socket: SimulatedWebSocket): readonly ALAckPayload[] {
    return readMessages(socket)
        .filter((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)
        .map((message) => decodeALAckPayload(JSON.parse(message.payload.resource)));
}

function readNacks(socket: SimulatedWebSocket): readonly ALNackPayload[] {
    return readMessages(socket)
        .filter((message) => message.payload.typeId === AL_CONTROL_NACK_TYPE_ID)
        .map((message) => decodeALNackPayload(JSON.parse(message.payload.resource)));
}
