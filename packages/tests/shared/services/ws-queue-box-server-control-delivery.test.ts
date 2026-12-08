import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    createQueueBoxPubSubOutboxPublisher,
    installQueueBoxPubSubBridge,
    type QueueBoxPubSubOutboxPublisher
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';

import { isRoomScopedALMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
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

import { createOutboundTestRuntimeFor } from '../alm/outbound-runtime-test-fixture.ts';
import { SimulatedWebSocket } from '../native-websocket-fixture.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';

/** Every instance of one deployment shares this server peer id, as `wsRuntimeName` does in production. */
const SERVER_ID = 'server';
const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const ROOM = { ...SCOPE, groupId: 'room-1' };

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
}

interface ControlClusterFixture {
    /** The instance holding Alice's socket; Alice's message arrives here. */
    readonly owner: ControlInstance;
    /** An instance of the same deployment without Alice's socket, sharing every queue and store. */
    readonly other: ControlInstance | undefined;
    readonly alice: SimulatedWebSocket;
    readonly outbox: InMemoryQueueBox;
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
    const stores: SharedStores = {
        outbox,
        inbound: createInMemoryALAdmissionState(new InMemoryQueueBox()),
        outbound: createDefaultInMemoryALOutboundRuntimeStores({
            nowMs,
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), nowMs)
        })
    };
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
        publisher: bus === undefined
            ? undefined
            : createQueueBoxPubSubOutboxPublisher({ bridge: bus, channel: 'ws', publisherId: 'instance-0' })
    });
    if (bus === undefined) {
        return { owner, other: undefined, alice, outbox, releaseOwnerClaims };
    }
    const other = createControlInstance({
        stores,
        connections: [],
        isClaimHeld: undefined,
        publisher: createQueueBoxPubSubOutboxPublisher({ bridge: bus, channel: 'ws', publisherId: 'instance-1' })
    });
    await installTestClusterBridges([owner, other]);
    return { owner, other, alice, outbox, releaseOwnerClaims };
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
    const { stores, connections, isClaimHeld, publisher } = input;
    const socket = new JsonWebSocketServer();
    for (const connection of connections) {
        attachTestWebSocket(socket, connection);
    }
    const recipients = () => [...socket.connections.keys()].map((peerId) => ({ peerId, connectionId: peerId }));
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher?.publish,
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
        authorize: async (message) =>
            isRoomScopedALMessage(message)
                ? { authorized: true, roomAudience: { recipientPeerIds: ['a'], snapshotVersion: 1 } }
                : { authorized: true }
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
    const nowMs = Date.now();
    const message: ALMessage = {
        id: { v: 4, msgId: 'to-server', ts: nowMs, senderId: 'a', traceId: 'trace-ws-queue-box-server-control-delivery' },
        route: { topicId: 'room.command', resourceId: 'to-server', contextId: ROOM.groupId },
        targets: { mode: 'unicast', toPeerId: SERVER_ID, groupRef: ROOM },
        constraints: { expiresAtMs: nowMs + 30_000 },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'command.v1', contentType: 'application/json', resource: '{}' }
    };
    const admitted = await fixture.owner.service.acceptIncomingMessage(message, 'a');
    expect(admitted.right?.kind).toBe('admitted');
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
        .map((frame) => decodePersistedALMessage(frame))
        .filter((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)
        .map((message) => decodeALAckPayload(JSON.parse(message.payload.resource)));
}

/** The outbox rows that carry a server ACK, as the cluster publication would find them. */
async function readOutboxAckRows(outbox: InMemoryQueueBox): Promise<readonly ResourceEntry[]> {
    const entries = await Promise.all((await outbox.getAllKeys()).map((key) => outbox.getItem(key)));
    return entries.flatMap((entry) =>
        entry?.typeId === EnqueuedType.WS_OUTBOX &&
            decodePersistedALMessage(entry.resource).payload.typeId === AL_CONTROL_ACK_TYPE_ID
            ? [entry]
            : []
    );
}
