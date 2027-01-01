import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    createQueueBoxPubSubOutboxPublisher,
    installQueueBoxPubSubBridge,
    type QueueBoxPubSubOutboxPublisher
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';

import { isRoomScopedALMessage, type ALMessage, type ALTargets } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID, AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALAckPayload, decodeALNackPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { newALAckControlMessage, type ALAckPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend, type ALAdmissionMemoryState } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { toALIdentityConflictNack } from '@shared/alm/delivery/al-control-identity-conflict.ts';
import { createALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import { WsQueueBoxServerControlDelivery } from '@shared/services/ws-queue-box-server/ws-queue-box-server-control-delivery.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { decodeSentALMessage } from '../al-contracts/wire-form/decode-sent-al-message.ts';
import { createOutboundTestRuntimeFor } from '../alm/outbound-runtime-test-fixture.ts';
import { SimulatedWebSocket } from '../native-websocket-fixture.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';

/** Every instance of one deployment shares this server peer id, as `wsRuntimeName` does in production. */
const SERVER_ID = 'server';
const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const ROOM = { ...SCOPE, groupId: 'room-1' };

/** Whether the room authority's view is current: a room message is kept for admission while it is not. */
interface RoomView {
    inSync: boolean;
}

interface ControlInstance {
    readonly service: WsQueueBoxServerService;
    readonly engine: InboxOutboxEngine;
    readonly publisher: QueueBoxPubSubOutboxPublisher | undefined;
}

interface ControlInstanceInput {
    readonly stores: SharedStores;
    readonly connections: readonly ConnectionContext[];
    readonly isClaimHeld: (() => boolean) | undefined;
    /** The instance's end of the cluster bus; undefined, a single instance. */
    readonly publisher: QueueBoxPubSubOutboxPublisher | undefined;
    readonly roomView: RoomView;
    readonly parkLosses: ALInboundParkLosses;
}

interface ControlClusterFixture {
    readonly roomView: RoomView;
    /** What either instance lost. */
    readonly parkLosses: ALInboundParkLosses;
    /** The instance holding Alice's socket; Alice's message arrives here. */
    readonly owner: ControlInstance;
    /** An instance of the same deployment without Alice's socket, sharing every queue and store. */
    readonly other: ControlInstance | undefined;
    readonly alice: SimulatedWebSocket;
    readonly outbox: InMemoryQueueBox;
    readonly inboundWork: InMemoryQueueBox;
    /** Lets the owner's inbound work claim rows; until then only the other instance can. */
    readonly releaseOwnerClaims: () => void;
}

interface SharedStores {
    readonly outbox: InMemoryQueueBox;
    readonly inbound: ALAdmissionMemoryState;
    readonly outbound: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
}

describe('WS server control sends across instances', () => {
    afterEach(() => vi.restoreAllMocks());

    it('hands the ACK to the cluster outbox when the claiming instance holds no socket for its target', async () => {
        const fixture = await createControlClusterFixture({ cluster: true, holdOwnerClaims: true });
        const other = fixture.other!;

        await admitServerAddressedMessage(fixture);

        // The owner's own commit would otherwise start a batch that claims the ACK row before any other
        // instance can, so it reserves nothing until the ACK has arrived.
        await expect.poll(async () => {
            await other.engine.runOnce();
            return readAcks(fixture.alice).map((ack) => [ack.ackedMsgId, ack.fromPeerId, ack.logicalRecipientPeerId]);
        }).toEqual([['to-server', SERVER_ID, SERVER_ID]]);
        fixture.releaseOwnerClaims();
        await runRounds([other, fixture.owner], 3);
        expect(readAcks(fixture.alice)).toHaveLength(1);
    });

    it('sends the ACK once from the instance holding the socket and hands nothing to the outbox', async () => {
        const fixture = await createControlClusterFixture({ cluster: true });

        await admitServerAddressedMessage(fixture);

        await expect.poll(async () => {
            await fixture.owner.engine.runOnce();
            return readAcks(fixture.alice).map((ack) => ack.ackedMsgId);
        }).toEqual(['to-server']);
        await runRounds([fixture.owner, fixture.other!], 3);
        expect(readAcks(fixture.alice)).toHaveLength(1);
        expect(await readOutboxAckRows(fixture.outbox)).toEqual([]);
    });

    it('ends a handed-off ACK after one publication when no instance holds its target\'s socket', async () => {
        const fixture = await createControlClusterFixture({ cluster: true });
        const other = fixture.other!;
        const log = vi.spyOn(console, 'log');
        await admitServerAddressedMessage(fixture);
        await fixture.alice.receiveClose(1000, 'gone');

        await expect.poll(async () => {
            await other.engine.runOnce();
            return (await readOutboxAckRows(fixture.outbox)).map((row) => row.status);
        }).toEqual(['COMPLETED']);
        await runRounds([other, fixture.owner], 3);
        expect((await readOutboxAckRows(fixture.outbox)).map((row) => row.status)).toEqual(['COMPLETED']);
        expect(readAcks(fixture.alice)).toEqual([]);
        expect(log).toHaveBeenCalledWith(expect.stringMatching(
            /^WS server control al\.control\.ack\.v3 \S+ has no socket for a here; handed to the cluster outbox \(admitted\)$/
        ));
    });

    it('keeps an instance without a cluster publisher as it was: it warns and writes no outbox row', async () => {
        const fixture = await createControlClusterFixture({ cluster: false });
        const warn = vi.spyOn(console, 'warn');
        await admitServerAddressedMessage(fixture);
        await fixture.alice.receiveClose(1000, 'gone');

        await expect.poll(async () => {
            await fixture.owner.engine.runOnce();
            return warn.mock.calls.map(([line]) => line);
        }).toContain(`Cannot resolve WS server control target a for ${AL_CONTROL_ACK_TYPE_ID}`);
        await runRounds([fixture.owner], 3);
        expect(await readOutboxAckRows(fixture.outbox)).toEqual([]);
        expect(readAcks(fixture.alice)).toEqual([]);
    });
});

describe('the NACK of a kept room send whose replay finds nobody it names', () => {
    afterEach(() => vi.restoreAllMocks());

    it('is sent live only for a receipted list: with no socket of its sender here it is dropped and counted, writing no row (D1433)', async () => {
        const fixture = await createControlClusterFixture({ cluster: true, holdOwnerClaims: true });

        await replayKeptSend(fixture, fixture.other!, { mode: 'broadcast', scope: 'room', groupRef: ROOM, recipientPeerIds: ['gone'] });

        expect(await readOutboxRows(fixture.outbox, AL_CONTROL_NACK_TYPE_ID)).toEqual([]);
        expect(fixture.parkLosses.getDroppedUnreachableListNacks()).toBe(1);
        expect(fixture.parkLosses.getDroppedIdentityConflictNacks()).toBe(0);
        expect(readNackReasons(fixture.alice)).toEqual(['not-yet-in-sync']);
    });

    it('still reaches the sender of a unicast on another instance through its outbox row', async () => {
        const fixture = await createControlClusterFixture({ cluster: true, holdOwnerClaims: true });

        await replayKeptSend(fixture, fixture.other!, { mode: 'unicast', toPeerId: 'gone', groupRef: ROOM });

        expect(await readOutboxRows(fixture.outbox, AL_CONTROL_NACK_TYPE_ID)).toHaveLength(1);
        await expect.poll(async () => {
            await runRounds([fixture.other!], 1);
            return readNackReasons(fixture.alice);
        }).toEqual(['not-yet-in-sync', 'unauthorized']);
        expect(fixture.parkLosses.getDroppedUnreachableListNacks()).toBe(0);
    });

    it('reaches the sender of a list live from the instance that holds its socket (D1433)', async () => {
        const fixture = await createControlClusterFixture({ cluster: true });

        await replayKeptSend(fixture, fixture.owner, { mode: 'broadcast', scope: 'room', groupRef: ROOM, recipientPeerIds: ['gone'] });

        expect(readNackReasons(fixture.alice)).toEqual(['not-yet-in-sync', 'unauthorized']);
        expect(await readOutboxRows(fixture.outbox, AL_CONTROL_NACK_TYPE_ID)).toEqual([]);
        expect(fixture.parkLosses.getDroppedUnreachableListNacks()).toBe(0);
    });
});

describe('the cluster hand-off row of a server control', () => {
    afterEach(() => vi.restoreAllMocks());

    it('lives until the control\'s own expiry when it has one, else for 30 s from the control\'s creation', async () => {
        const handOff = createHandOffFixture();
        const lasting = { ...serverAck('ack-lasting'), constraints: { expiresAtMs: HAND_OFF_NOW_MS + 5_000 } };
        handOff.advanceClock(3_000);

        await handOff.delivery.sendControlMessage(serverAck('ack-default'));
        await handOff.delivery.sendControlMessage(lasting);

        expect(await handOff.readRowExpiry('ack-default')).toBe(HAND_OFF_NOW_MS + 30_000);
        expect(await handOff.readRowExpiry('ack-lasting')).toBe(HAND_OFF_NOW_MS + 5_000);
    });

    it('writes no row for a control without its own expiry first handed off more than 30 s after its creation', async () => {
        const handOff = createHandOffFixture();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        handOff.advanceClock(31_000);

        await handOff.delivery.sendControlMessage(serverAck('ack-late'));

        expect(await handOff.readRowKeys()).toEqual([]);
        expect(await handOff.readRowExpiry('ack-late')).toBeUndefined();
    });

    it('hands a control off again later as the same row, as a retried send re-sends it', async () => {
        const handOff = createHandOffFixture();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);

        await handOff.delivery.sendControlMessage(serverAck('ack-again'));
        const rowsAfterFirst = await handOff.readRowKeys();
        handOff.advanceClock(5_000);
        await expect(handOff.delivery.sendControlMessage(serverAck('ack-again'))).resolves.toBeUndefined();

        expect(await handOff.readRowExpiry('ack-again')).toBe(HAND_OFF_NOW_MS + 30_000);
        expect(rowsAfterFirst.length).toBeGreaterThan(0);
        expect(await handOff.readRowKeys()).toEqual(rowsAfterFirst);
    });
});

describe('an identity-conflict NACK of the WS server', () => {
    it('goes live to the refused control\'s socket and writes no row', async () => {
        const handOff = createHandOffFixture({ liveSockets: 1 });

        await handOff.delivery.sendControlMessage(identityConflictNack());

        expect(handOff.liveSends).toEqual([['a', 'identity-conflict']]);
        expect(await handOff.readRowKeys()).toEqual([]);
        expect(handOff.inboundLosses.getDroppedIdentityConflictNacks()).toBe(0);
    });

    it('is dropped and counted without a socket here, writing no cluster outbox row', async () => {
        const handOff = createHandOffFixture({ liveSockets: 0 });

        await handOff.delivery.sendControlMessage(identityConflictNack());

        expect(await handOff.readRowKeys()).toEqual([]);
        expect(handOff.inboundLosses.getDroppedIdentityConflictNacks()).toBe(1);
    });
});

const HAND_OFF_NOW_MS = 1_800_000_000_000;

interface HandOffFixture {
    readonly delivery: WsQueueBoxServerControlDelivery;
    readonly inboundLosses: ALInboundParkLosses;
    /** The peer and NACK reason of each control sent live, in send order. */
    readonly liveSends: readonly (readonly [string, string | undefined])[];
    advanceClock(ms: number): void;
    readRowExpiry(msgId: string): Promise<number | undefined>;
    readRowKeys(): Promise<readonly string[]>;
}

/** A control delivery whose outbound owner is real, on an instance holding `liveSockets` of the target's sockets. */
function createHandOffFixture(options: Readonly<{ liveSockets: number; }> = { liveSockets: 0 }): HandOffFixture {
    let currentMs = HAND_OFF_NOW_MS;
    const nowMs = () => currentMs;
    const stores = createDefaultInMemoryALOutboundRuntimeStores({
        nowMs,
        decodePrepared: decodeWsQueueBoxServerPreparedMessage
    });
    const runtime = createOutboundTestRuntimeFor<WsQueueBoxServerPreparedMessage>({
        decodePreparedMessage: decodeWsQueueBoxServerPreparedMessage,
        stores,
        nowMs,
        planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] }),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const inboundLosses = new ALInboundParkLosses();
    const liveSends: (readonly [string, string | undefined])[] = [];
    const delivery = new WsQueueBoxServerControlDelivery({
        liveDelivery: {
            sendToResolvedPeer: ({ peerId, message }) => {
                if (options.liveSockets > 0) {
                    liveSends.push([peerId, decodeALNackPayload(JSON.parse(message.payload.resource)).reason]);
                }
                return options.liveSockets;
            }
        },
        clusterPublication: { hasPublisher: () => true },
        outbound: runtime,
        inboundLosses
    });
    return {
        delivery,
        inboundLosses,
        liveSends,
        advanceClock: (ms) => {
            currentMs += ms;
        },
        readRowExpiry: async (msgId) => (await stores.admissionStore.readSentMessage(msgId))?.msg.constraints?.expiresAtMs,
        readRowKeys: async () => (await stores.workQueue.getAllKeys()).map((key) => JSON.stringify(key))
    };
}

/** The server's answer to `a`'s ACK `ack-1`, refused because another control holds that identity. */
function identityConflictNack(): ALMessage {
    const control = newALAckControlMessage(
        { v: 4, msgId: 'ack-1', senderId: 'a', ts: HAND_OFF_NOW_MS, traceId: 'trace-ws-queue-box-server-control-delivery' },
        toTestALAckPayload({
            ackedMsgId: 'from-b',
            fromPeerId: 'a',
            toPeerId: 'b',
            originPeerId: 'b',
            logicalRecipientPeerId: 'a',
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: HAND_OFF_NOW_MS
        })
    );
    return toALIdentityConflictNack({
        control,
        selfPeerId: SERVER_ID,
        nackMsgId: 'nack-1',
        nowMs: HAND_OFF_NOW_MS
    });
}

function serverAck(msgId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId, senderId: SERVER_ID, ts: HAND_OFF_NOW_MS, traceId: 'trace-ws-queue-box-server-control-delivery' },
        toTestALAckPayload({
            ackedMsgId: 'to-server',
            fromPeerId: SERVER_ID,
            toPeerId: 'a',
            originPeerId: 'a',
            logicalRecipientPeerId: SERVER_ID,
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: HAND_OFF_NOW_MS
        })
    );
}

async function createControlClusterFixture(
    options: Readonly<{ cluster: boolean; holdOwnerClaims?: boolean; }>
): Promise<ControlClusterFixture> {
    const nowMs = Date.now;
    const outbox = new InMemoryQueueBox(new Map());
    const inboundWork = new InMemoryQueueBox();
    const stores: SharedStores = {
        outbox,
        inbound: createInMemoryALAdmissionState(inboundWork),
        outbound: createDefaultInMemoryALOutboundRuntimeStores({
            nowMs,
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), nowMs)
        })
    };
    const roomView: RoomView = { inSync: true };
    const parkLosses = new ALInboundParkLosses();
    const alice = new SimulatedWebSocket('ws://alice');
    await alice.open();
    let ownerClaimsHeld = options.holdOwnerClaims === true;
    const releaseOwnerClaims = () => {
        ownerClaimsHeld = false;
    };
    const bus = options.cluster ? createTestClusterBus() : undefined;
    const owner = createControlInstance({
        stores,
        connections: [new ConnectionContext({ id: 'a', socket: alice })],
        isClaimHeld: () => ownerClaimsHeld,
        roomView,
        parkLosses,
        publisher: bus === undefined
            ? undefined
            : createQueueBoxPubSubOutboxPublisher({ bridge: bus, channel: 'ws', publisherId: 'instance-0' })
    });
    if (bus === undefined) {
        return { owner, other: undefined, alice, outbox, inboundWork, roomView, parkLosses, releaseOwnerClaims };
    }
    const other = createControlInstance({
        stores,
        connections: [],
        isClaimHeld: undefined,
        roomView,
        parkLosses,
        publisher: createQueueBoxPubSubOutboxPublisher({ bridge: bus, channel: 'ws', publisherId: 'instance-1' })
    });
    await installTestClusterBridges([owner, other]);
    return { owner, other, alice, outbox, inboundWork, roomView, parkLosses, releaseOwnerClaims };
}

/** The same shared work queue, which reserves nothing for this instance while `isHeld()` is true. */
function holdWorkQueueClaims(shared: InMemoryQueueBox, isHeld: (() => boolean) | undefined): InMemoryQueueBox {
    if (isHeld === undefined) {
        return shared;
    }
    const claimMethods = new Set<PropertyKey>(['reserveEntries', 'reserveTimeoutEntries', 'reserveOverdueRetryEntries']);
    return new Proxy(shared, {
        get: (target, property) => {
            const member = Reflect.get(target, property, target);
            if (typeof member !== 'function') {
                return member;
            }
            return claimMethods.has(property)
                ? async (...args: object[]) => isHeld() ? new Map() : await member.apply(target, args)
                : member.bind(target);
        }
    });
}

function createControlInstance(input: ControlInstanceInput): ControlInstance {
    const { stores, connections, isClaimHeld, publisher, roomView, parkLosses } = input;
    const socket = new JsonWebSocketServer();
    for (const connection of connections) {
        attachTestWebSocket(socket, connection);
    }
    const recipients = () => [...socket.connections.keys()].map((peerId) => ({ peerId, connectionId: peerId }));
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher?.publish,
        parkLosses,
        inboundVolatileStores: undefined,
        outbox: stores.outbox,
        socket,
        name: SERVER_ID,
        queueEngine: engine,
        forwardsRoomScopedMessages: false,
        readAuthenticatedConnectionScope: (connection) =>
            socket.connections.get(connection.id) === connection
                ? { scope: SCOPE, expiresAtEpochMs: Date.now() + 60_000 }
                : undefined,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: (peerId) => recipients().filter((recipient) => recipient.peerId === peerId),
            resolveBroadcastRecipients: recipients
        },
        inboundStores: {
            admissionStore: createALInboundAdmissionStore({
                namespace: 'ws-server-control',
                nowMs: Date.now,
                backend: new InMemoryAdmissionBackend(stores.inbound, Date.now),
                orderingTrackTtlMs: 300000,
                supersedenceTrackTtlMs: 300000,
                retention: normalizeALRuntimeStoreRetention(),
                maxOrderingTracks: undefined,
                maxDeliveredMarkers: undefined
            }),
            workQueue: holdWorkQueueClaims(stores.inbound.workQueue, isClaimHeld)
        },
        outboundStores: stores.outbound
    });
    service.authorizeInboundMessagesWith({
        sendNacks: true,
        authorize: async (message) => {
            if (!isRoomScopedALMessage(message)) {
                return { authorized: true };
            }
            return roomView.inSync
                ? { authorized: true, roomAudience: { recipientPeerIds: ['a'], snapshotVersion: 1 } }
                : { authorized: false, reason: 'not-yet-in-sync', logMessage: 'The room view is behind the message', sendNack: true };
        }
    });
    // Every instance runs the router; a message addressed to the server has no fanout.
    service.onAnyInboxMessageDo('router', { onMessage: async () => {} });
    onTestFinished(() => service.dispose());
    return { service, engine, publisher };
}

function createTestClusterBus(): QueueBoxPubSubBridge {
    const subscribers: ((message: QueueBoxPubSubMessage) => Promise<void> | void)[] = [];
    const bus: QueueBoxPubSubBridge = {
        subscribe: async (_channel, subscriber) => {
            subscribers.push(subscriber);
        },
        publish: async (_channel, message) => {
            await Promise.all(subscribers.map(async (subscriber) => await subscriber(message)));
        }
    };
    return bus;
}

async function installTestClusterBridges(instances: readonly ControlInstance[]): Promise<void> {
    for (const { service, publisher } of instances) {
        if (publisher !== undefined) {
            await installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: service });
        }
    }
}

async function admitServerAddressedMessage(fixture: ControlClusterFixture): Promise<void> {
    const message = roomCommand('to-server', { mode: 'unicast', toPeerId: SERVER_ID, groupRef: ROOM });
    const admitted = await fixture.owner.service.acceptIncomingMessage(message, 'a');
    expect(admitted.right?.kind).toBe('admitted');
}

/** Alice's send the room view was behind on, kept, then replayed to its refusal by `replaying` once the view caught up. */
async function replayKeptSend(fixture: ControlClusterFixture, replaying: ControlInstance, targets: ALTargets): Promise<void> {
    fixture.roomView.inSync = false;
    const kept = await fixture.owner.service.acceptIncomingMessage(roomCommand('kept', targets), 'a');
    expect(kept.right?.kind).toBe('pending-admission');
    fixture.roomView.inSync = true;
    await expect.poll(async () => {
        await replaying.engine.runOnce();
        return (await fixture.inboundWork.getItem((await fixture.inboundWork.getAllKeys())[0]!))?.status;
    }, { timeout: 5_000 }).toBe('COMPLETED');
}

function roomCommand(msgId: string, targets: ALTargets): ALMessage {
    const nowMs = Date.now();
    return {
        id: { v: 4, msgId, ts: nowMs, senderId: 'a', traceId: 'trace-ws-queue-box-server-control-delivery' },
        route: { topicId: 'room.command', resourceId: msgId, contextId: ROOM.groupId },
        targets,
        constraints: { expiresAtMs: nowMs + 30_000 },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'command.v1', contentType: 'application/json', resource: '{}' }
    };
}

async function runRounds(instances: readonly ControlInstance[], rounds: number): Promise<void> {
    for (let round = 0; round < rounds; round += 1) {
        for (const instance of instances) {
            await instance.engine.runOnce();
        }
    }
}

function readAcks(socket: SimulatedWebSocket): readonly ALAckPayload[] {
    return socket.sent
        .map((frame) => decodeSentALMessage(frame))
        .filter((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)
        .map((message) => decodeALAckPayload(JSON.parse(message.payload.resource)));
}

function readNackReasons(socket: SimulatedWebSocket): readonly string[] {
    return socket.sent
        .map((frame) => decodeSentALMessage(frame))
        .filter((message) => message.payload.typeId === AL_CONTROL_NACK_TYPE_ID)
        .map((message) => decodeALNackPayload(JSON.parse(message.payload.resource)).reason);
}

async function readOutboxAckRows(outbox: InMemoryQueueBox): Promise<readonly ResourceEntry[]> {
    return await readOutboxRows(outbox, AL_CONTROL_ACK_TYPE_ID);
}

/** The outbox rows that carry a server control of `typeId`, as the cluster publication would find them. */
async function readOutboxRows(outbox: InMemoryQueueBox, typeId: string): Promise<readonly ResourceEntry[]> {
    const entries = await Promise.all((await outbox.getAllKeys()).map((key) => outbox.getItem(key)));
    return entries.flatMap((entry) =>
        entry?.typeId === EnqueuedType.WS_OUTBOX &&
            decodePersistedALMessage(entry.resource).payload.typeId === typeId
            ? [entry]
            : []
    );
}
