import '../../setup-browser-indexeddb.ts';

import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    newALBroadcastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey, type ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import {
    createCheckpointALOutboundRuntimeStores,
    createDefaultInMemoryALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundControlAdmissionResult,
    ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import { ALStorageHealth } from '@shared/alm/storage/al-storage-health.ts';
import {
    createCountingIndexedDbOperationObserver,
    type CountingIndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import {
    createDefaultWsQueueBoxClientService,
    type WsQueueBoxClientService
} from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import {
    createTakeableDurableWorkOwnership,
    GLOBAL_CHECKPOINT_TIMERS,
    TEST_CHECKPOINT_SETTINGS
} from '../alm/checkpoint/al-checkpoint-test-support.ts';
import { createOutboundRuntimeWithWorkTask, holdOutboundClaims, runOutboundWorkTask } from '../alm/outbound-runtime-test-fixture.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const SERVER_PEER_ID = 'server';
const ACK_TIMEOUT_MS = 100;
const ONE_RETRY: ALQosPolicyRequest = {
    ack: { algo: 'receiver', opts: { timeoutMs: ACK_TIMEOUT_MS } },
    retry: { algo: 'exp-backoff', opts: { maxAttempts: 1 } }
};

const ONE_CHECKPOINTED_RETRY: ALQosPolicyRequest = { ...ONE_RETRY, durability: { algo: 'local-checkpoint' } };

/** An ordered room send whose one hop is the server, with a gap repair the server may ask for; its receipt does not time out within the test. */
const ORDERED_ROOM_SEND: ALQosPolicyRequest = {
    ack: { algo: 'hop', opts: { timeoutMs: 30_000 } },
    retry: { algo: 'exp-backoff', opts: { maxAttempts: 1 } },
    repair: { algo: 'retransmit', opts: { maxRepairs: 1 } }
};
const ORDERING_KEY = 'room-stream';

/** What the client's outbound owner decided about one control its server sent. */
interface ControlAdmissionObservation {
    readonly targetMsgId: string;
    readonly outcome: ALOutboundControlAdmissionResult['kind'];
}

interface OwnHopRetryFixture {
    readonly service: WsQueueBoxClientService;
    readonly sentFrames: readonly string[];
    readonly outboundStores: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly controlAdmissions: readonly ControlAdmissionObservation[];
}

interface CheckpointedOwnHopRetryFixture {
    readonly service: WsQueueBoxClientService;
    readonly sentFrames: readonly string[];
    readonly checkpointStores: ALCheckpointOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly observer: CountingIndexedDbOperationObserver;
    /** What the checkpoint store states, the recovery outcome of a restore among it. */
    readonly storage: readonly ALStorageEvent[];
}

describe('WS client retry of its own hop after an acknowledgement timeout', () => {
    beforeEach(() =>
        onTestFinished(() => {
            vi.useRealTimers();
            TestWebSocket.instances.length = 0;
        })
    );

    it('resends a receiver command addressed to the server, which names its room, with the same msgId', async () => {
        vi.useFakeTimers();
        const fixture = createOwnHopRetryFixture();
        const command = serverCommand();

        await enqueueAndSettle(fixture.service, command);
        expect(fixture.sentFrames).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS);
        await expect.poll(async () => {
            await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS);
            return fixture.sentFrames.length;
        }).toBe(2);

        expect(fixture.sentFrames.map((frame) => decodePersistedALMessage(frame).id.msgId))
            .toEqual([command.id.msgId, command.id.msgId]);
    });

    it('writes a receiver room send the server never answers once more on its first-hop wait, its one retry, and schedules no acknowledgement timeout: the server owns the receipt once it answers', async () => {
        vi.useFakeTimers();
        const fixture = createOwnHopRetryFixture();
        const roomSend = receiverRoomSend();

        await enqueueAndSettle(fixture.service, roomSend);
        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS * 4);
        await runOutboundWorkTask(fixture.service);

        expect(fixture.sentFrames).toHaveLength(2);
        expect(await fixture.outboundStores.admissionStore.readReceiptState({ originPeerId: 'self', msgId: roomSend.id.msgId }))
            .toBeUndefined();
        const effectKinds = await readOutboundEffectKinds(fixture.outboundStores);
        expect(effectKinds).not.toContain('ack-timeout');
        expect(effectKinds).toContain('first-hop-timeout');
    });

    it('admits the server\'s not-yet-in-sync NACK on a room send, which ends its first-hop wait: no retry is scheduled for it and no second frame follows', async () => {
        vi.useFakeTimers();
        const fixture = createOwnHopRetryFixture();
        const roomSend = receiverRoomSend();
        await enqueueAndSettle(fixture.service, roomSend);

        const admitted = await fixture.service.acceptIncomingMessage(serverAdvisoryNack(roomSend, 'not-yet-in-sync'));
        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS);
        await runOutboundWorkTask(fixture.service);

        expect(admitted.right).toEqual({ kind: 'control', handled: false });
        expect(fixture.controlAdmissions).toEqual([{ targetMsgId: roomSend.id.msgId, outcome: 'committed' }]);
        expect(fixture.sentFrames).toHaveLength(1);
        expect(await readOutboundEffectKinds(fixture.outboundStores)).not.toContain('nack-retry');
    });

    // The server's capacity refusal is retryable only because the origin reads `overloaded` this way (caps ruling 5).
    it('commits the server\'s overloaded NACK on a receipted room send, keeps its first-hop wait and writes the same msgId again at the wait\'s deadline', async () => {
        vi.useFakeTimers();
        const fixture = createOwnHopRetryFixture();
        const roomSend = receiverRoomSend();
        await enqueueAndSettle(fixture.service, roomSend);

        const admitted = await fixture.service.acceptIncomingMessage(serverAdvisoryNack(roomSend, 'overloaded'));

        expect(admitted.right).toEqual({ kind: 'control', handled: false });
        expect(fixture.controlAdmissions).toEqual([{ targetMsgId: roomSend.id.msgId, outcome: 'committed' }]);
        expect(await readOutboundEffectKinds(fixture.outboundStores)).toContain('first-hop-timeout');
        expect(fixture.sentFrames).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS - 1);
        await runOutboundWorkTask(fixture.service);

        expect(fixture.sentFrames).toHaveLength(1);
        expect(await readOutboundEffectKinds(fixture.outboundStores)).not.toContain('nack-retry');

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS * 4);
        await runOutboundWorkTask(fixture.service);

        expect(fixture.sentFrames.map((frame) => decodePersistedALMessage(frame).id.msgId))
            .toEqual([roomSend.id.msgId, roomSend.id.msgId]);
    });

    it('retransmits the sequence its server hop reports missing from an ordered room send, on the server gap NACK alone', async () => {
        vi.useFakeTimers();
        const fixture = createOwnHopRetryFixture();
        const sends = [1, 2, 3].map((seq) => orderedRoomSend(seq, ORDERED_ROOM_SEND));
        for (const send of sends) {
            await enqueueAndSettle(fixture.service, send);
        }
        expect(fixture.sentFrames).toHaveLength(3);

        const admitted = await fixture.service.acceptIncomingMessage(serverGapNack(sends[2], [{ from: 2, to: 2 }]));

        expect(admitted.right?.kind).toBe('control');
        expect(fixture.controlAdmissions).toEqual([{ targetMsgId: sends[2].id.msgId, outcome: 'committed' }]);
        await expect.poll(async () => {
            await vi.advanceTimersByTimeAsync(10);
            return fixture.sentFrames.length;
        }, { timeout: 5_000 }).toBe(4);
        expect(decodePersistedALMessage(fixture.sentFrames[3]).id.msgId).toBe(sends[1].id.msgId);
    });

    it('retransmits the missing sequence of an ordered room send at the browser defaults, which track no receipt, on the server gap NACK', async () => {
        vi.useFakeTimers();
        const fixture = createOwnHopRetryFixture();
        const sends = [1, 2, 3].map((seq) => orderedRoomSend(seq, undefined));
        for (const send of sends) {
            await enqueueAndSettle(fixture.service, send);
        }
        expect(fixture.sentFrames).toHaveLength(3);

        const admitted = await fixture.service.acceptIncomingMessage(serverGapNack(sends[2], [{ from: 2, to: 2 }]));

        expect(admitted.right?.kind).toBe('control');
        expect(fixture.controlAdmissions).toEqual([{ targetMsgId: sends[2].id.msgId, outcome: 'committed' }]);
        await expect.poll(async () => {
            await vi.advanceTimersByTimeAsync(10);
            return fixture.sentFrames.length;
        }, { timeout: 5_000 }).toBe(4);
        expect(decodePersistedALMessage(fixture.sentFrames[3]).id.msgId).toBe(sends[1].id.msgId);
    });

    it('retries a checkpointed command the next service of the session restores, with the same msgId, once its acknowledgement times out', async () => {
        const dbName = `ws-client-own-hop-retry-${crypto.randomUUID()}`;
        const reloaded = createCheckpointedOwnHopRetryFixture(dbName);
        const command = serverCommand(ONE_CHECKPOINTED_RETRY);
        // The first frame reaches the transport fake and nobody: as a frame a carrier accepted and never delivered.
        await enqueueAndSettle(reloaded.service, command);
        expect(reloaded.sentFrames).toHaveLength(1);
        const held = holdOutboundClaims(reloaded.checkpointStores);
        reloaded.checkpointStores.checkpoint.flush();
        await vi.waitFor(() => expect(reloaded.observer.getCounts().byKind.write).toBeGreaterThanOrEqual(1));
        await reloaded.service.close();
        await held.release(reloaded.service);

        const restored = createCheckpointedOwnHopRetryFixture(dbName);

        await vi.waitFor(() => expect(restored.sentFrames).toHaveLength(1), { timeout: 5_000 });
        expect(decodePersistedALMessage(restored.sentFrames[0]).id.msgId).toBe(command.id.msgId);
        expect(reloaded.sentFrames).toHaveLength(1);
        expect(restored.storage.filter((event) => event.kind === 'recovery').at(-1))
            .toMatchObject({ kind: 'recovery', storeId: 'ws-client-own-hop-retry', outcome: { kind: 'restored', expired: 0 } });
    }, 20_000);
});

function createOwnHopRetryFixture(): OwnHopRetryFixture {
    const native = new TestWebSocket('ws://own-hop-retry-test');
    native.open();
    const socket = new JsonWebSocketClient('ws://own-hop-retry-test', createPassThroughTransportFaultPort());
    socket.ws = native;
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeALOutboundTransportMessage });
    const controlAdmissions: ControlAdmissionObservation[] = [];
    const service = createOutboundRuntimeWithWorkTask(() =>
        createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            outbox: new InMemoryQueueBox(new Map()),
            socket,
            sessionId: 'self',
            serverPeerId: SERVER_PEER_ID,
            outboundStores,
            outboundDiagnostics: (event) => {
                if (event.kind === 'control-admission') {
                    controlAdmissions.push({ targetMsgId: event.targetMsgId, outcome: event.outcome });
                }
            }
        }).enableDefaultCallbacks()
    );
    onTestFinished(() => service.close());
    return { service, sentFrames: native.sent, outboundStores, controlAdmissions };
}

/** A WS client over the session's checkpoint pair, owning the session's durable work, as a connected browser document is. */
function createCheckpointedOwnHopRetryFixture(dbName: string): CheckpointedOwnHopRetryFixture {
    const native = new TestWebSocket('ws://own-hop-retry-checkpoint-test');
    native.open();
    const socket = new JsonWebSocketClient('ws://own-hop-retry-checkpoint-test', createPassThroughTransportFaultPort());
    socket.ws = native;
    const observer = createCountingIndexedDbOperationObserver();
    const ownership = createTakeableDurableWorkOwnership(true);
    const storage: ALStorageEvent[] = [];
    const checkpointStores = createCheckpointALOutboundRuntimeStores<ALOutboundTransportMessage>({
        dbName,
        namespace: 'browser:ws-client-own-hop-retry',
        nowMs: Date.now,
        observer,
        decodePrepared: decodeALOutboundTransportMessage,
        storageHealth: new ALStorageHealth({ storeId: 'ws-client-own-hop-retry', storage: (event) => storage.push(event) }),
        ownership,
        ...TEST_CHECKPOINT_SETTINGS,
        timers: GLOBAL_CHECKPOINT_TIMERS
    });
    // A browser hands its WS client a started engine, whose first pass opens the lane's stores and restores the checkpoint.
    const queueEngine = new InboxOutboxEngine();
    queueEngine.start();
    const service = createOutboundRuntimeWithWorkTask(() =>
        createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            queueEngine,
            outbox: new InMemoryQueueBox(new Map()),
            socket,
            sessionId: 'self',
            serverPeerId: SERVER_PEER_ID,
            outboundCheckpointStores: checkpointStores,
            durableWorkOwnership: ownership
        }).enableDefaultCallbacks()
    );
    onTestFinished(async () => {
        const cleanup = await Promise.allSettled([service.close(), queueEngine.stop()]);
        const failure = cleanup.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
    return { service, sentFrames: native.sent, checkpointStores, observer, storage };
}

/** Admits a message and waits for the one owner batch the admission committed, the way the worker does. */
async function enqueueAndSettle(service: WsQueueBoxClientService, msg: ALMessage): Promise<void> {
    const result = await service.enqueueOutboxIfAbsent(msg);
    expect(result.verdict).toMatchObject({ kind: 'admitted' });
    await runOutboundWorkTask(service);
}

/** The shape the browser gives a command channel send addressed to the server (`sendWs` with a `peerId`). */
function serverCommand(qos: ALQosPolicyRequest = ONE_RETRY): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'room.relic.command', resourceId: 'command-1', contextId: ROOM.groupId },
            toPeerId: SERVER_PEER_ID,
            typeId: 'relic.command.v1',
            resource: { kind: 'start-expedition' },
            options: { groupRef: ROOM, ownership: 'shared', reliability: 'at-least-once', ack: 'receiver', qos }
        }
    );
}

/**
 * One sequence of an ordered at-least-once room send, which the WS client sends through its server hop. Without
 * a policy it is the browser's room send at its defaults: `ack` none, so no receipt is tracked, and one repair.
 */
function orderedRoomSend(seq: number, qos: ALQosPolicyRequest | undefined): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'room.chat', resourceId: `chat-${seq}`, contextId: ROOM.groupId },
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: { seq },
            options: { groupRef: ROOM, reliability: 'at-least-once', ordering: { orderingKey: ORDERING_KEY, seq }, qos }
        }
    );
}

/** The server's word, as the client's hop, that the track behind `trigger` misses `missingRanges`. */
function serverGapNack(trigger: ALMessage, missingRanges: readonly ALSeqRange[]): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `server-gap-${trigger.id.msgId}`, senderId: SERVER_PEER_ID, ts: Date.now(), traceId: 'trace-ws-queue-box-client-own-hop-retry' },
        toTestALNackPayload({
            msgId: trigger.id.msgId,
            fromPeerId: SERVER_PEER_ID,
            logicalRecipientPeerId: SERVER_PEER_ID,
            toPeerId: 'self',
            reason: 'gap',
            observedAtEpochMs: Date.now(),
            orderingKey: toALOrderingTrackKey(trigger),
            expectedSeq: missingRanges[0].from,
            missingRanges
        })
    );
}

/** The server's advisory word, as the client's hop, about `trigger`: held until the room is in sync, or refused for now. */
function serverAdvisoryNack(trigger: ALMessage, reason: 'not-yet-in-sync' | 'overloaded'): ALMessage {
    return newALNackControlMessage(
        {
            v: 4,
            msgId: `server-${reason}-${trigger.id.msgId}`,
            senderId: SERVER_PEER_ID,
            ts: Date.now(),
            traceId: 'trace-ws-queue-box-client-own-hop-retry'
        },
        toTestALNackPayload({
            msgId: trigger.id.msgId,
            fromPeerId: SERVER_PEER_ID,
            logicalRecipientPeerId: SERVER_PEER_ID,
            toPeerId: 'self',
            reason,
            observedAtEpochMs: Date.now()
        })
    );
}

function receiverRoomSend(): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'room.notification', resourceId: 'notice-1', contextId: ROOM.groupId },
            scope: 'room',
            typeId: 'notice.v1',
            resource: { text: 'hello' },
            options: { groupRef: ROOM, reliability: 'at-least-once', ack: 'receiver', qos: ONE_RETRY }
        }
    );
}

/** The `payload.kind` of every outbound effect row the client's work queue holds; canonical message rows are not effects. */
async function readOutboundEffectKinds(stores: ALOutboundRuntimeStores<ALOutboundTransportMessage>): Promise<readonly string[]> {
    const kinds: string[] = [];
    for (const key of await stores.workQueue.getAllKeys()) {
        const entry = key.topicId === 'AL_OUTBOUND' ? await stores.workQueue.getItem(key) : undefined;
        if (entry) {
            kinds.push((JSON.parse(entry.resource) as { payload: { kind: string; }; }).payload.kind);
        }
    }
    return kinds;
}
