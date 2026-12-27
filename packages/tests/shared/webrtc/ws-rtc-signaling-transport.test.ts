import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    newALEventRoute,
    newALUnicastMessage,
    readALTargetGroupRef,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { isPendingALOutboundWork } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createScriptedTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { toQRtcSignalingAdmission } from '@shared/webrtc/qrtc-signaling-admission.ts';
import {
    QRtcSignalingChannel,
    QRtcSignalingMsgType,
    QRtcSignalingType,
    type QRtcSignalingMessage,
    type QRtcSignalingTransportCallbacks
} from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { WsRtcSignalingTransportUsingWsQBox } from '@shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts';

import { runTurnsUntil } from '../run-turns-until.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';
import { createSignalingQueueBox, openSignalingConnection } from './ws-rtc-signaling-fixture.ts';

interface SignalingObservations {
    readonly lifecycle: string[];
    readonly messages: ALMessage[];
    readonly callbacks: QRtcSignalingTransportCallbacks;
}

beforeEach(() => vi.stubGlobal('WebSocket', TestWebSocket));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestWebSocket.instances.length = 0;
});

/** How long the socket holds a frame back in the baseline that shows a send returning before its write. */
const WRITE_HELD_MS = 60_000;

describe('WsRtcSignalingTransportUsingWsQBox', () => {
    it('reports socket lifecycle and receives only matching messages through queue-box routing', async () => {
        const service = createSignalingQueueBox();
        const observations = createSignalingObservations();
        const ignoredMessages: ALMessage[] = [];
        service.onInboxMessageDo('other', {
            onMessage: async (message) => {
                ignoredMessages.push(message);
            }
        });
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const socket = await openSignalingConnection(transport, observations.callbacks);
        const matching = createEnvelope('rtc', { hello: true });
        const ignored = createEnvelope('other', { ignored: true });

        socket.receive(JSON.stringify(ignored));
        await vi.waitFor(() => expect(ignoredMessages).toEqual([ignored]));
        socket.receive(JSON.stringify(matching));
        await vi.waitFor(() => expect(observations.messages).toEqual([matching]));

        socket.dispatchEvent(new Event('error'));
        socket.disconnect(1006, 'network-lost');
        expect(observations.lifecycle).toEqual([
            'open:session-1:token-1',
            'error:[object Event]',
            'close:session-1:token-1'
        ]);
    });

    it('retains admitted signaling until the consumer accepts it', async () => {
        const service = createSignalingQueueBox();
        const observations = createSignalingObservations();
        let deliveryAttempts = 0;
        observations.callbacks.onMessage = async (_sessionId, _token, message) => {
            deliveryAttempts += 1;
            if (deliveryAttempts === 1) {
                return 'retry';
            }
            observations.messages.push(message);
        };
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const socket = await openSignalingConnection(transport, observations.callbacks);
        const message = createEnvelope('rtc', { hello: true });

        socket.receive(JSON.stringify(message));

        await vi.waitFor(() => expect(deliveryAttempts).toBe(2));
        expect(observations.messages).toEqual([message]);
    });

    it('hands a signal that was sent twice to its receiver twice, and one frame that arrives twice once', async () => {
        const sender = new WsRtcSignalingTransportUsingWsQBox(createSignalingQueueBox('peer-1'), 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const sending = await openSignalingConnection(sender, createSignalingObservations().callbacks, {
            sessionId: 'peer-1'
        });
        const observations = createSignalingObservations();
        const receiver = new WsRtcSignalingTransportUsingWsQBox(createSignalingQueueBox('peer-2'), 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const receiving = await openSignalingConnection(receiver, observations.callbacks, { sessionId: 'peer-2' });

        await sender.send(createSignalingPayload());
        await sender.send(createSignalingPayload());
        await expect.poll(() => sending.sent).toHaveLength(2);
        const [first, second] = sending.sent;
        for (const frame of [first, first, second, second]) {
            receiving.receive(frame);
        }

        await expect.poll(() => observations.messages).toHaveLength(2);
        expect(observations.messages.map(({ payload }) => payload.resource)).toEqual([
            JSON.stringify(createSignalingPayload()),
            JSON.stringify(createSignalingPayload())
        ]);
    });

    it('writes every copy of an offer that was sent while its socket was closed once the socket is open again', async () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const service = createSignalingQueueBox('peer-1');
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const { callbacks } = createSignalingObservations();
        const socket = await openSignalingConnection(transport, callbacks, { sessionId: 'peer-1' });
        socket.disconnect(1006, 'network-lost');

        await transport.send(createSignalingPayload());
        for (const waitMs of [2_000, 4_000, 8_000]) {
            await vi.advanceTimersByTimeAsync(waitMs);
            await transport.send(createSignalingPayload());
        }
        const reopening = service.socket.connect();
        await vi.advanceTimersByTimeAsync(0);
        const reopened = TestWebSocket.instances.at(-1);
        reopened?.open();
        await reopening;
        await vi.advanceTimersByTimeAsync(2_000);

        expect(socket.sent).toEqual([]);
        expect(reopened?.sent).toHaveLength(4);
    });

    it('sends through an open socket without waking the outbox', async () => {
        const service = createSignalingQueueBox();
        let wakes = 0;
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' }),
            wakeOutbox: () => {
                wakes += 1;
            }
        });
        const events: RtcSignalingDiagnostics.Event[] = [];
        const socket = await openSignalingConnection(transport, createSignalingObservations().callbacks, {
            signalingDiagnostics: { nowEpochMs: Date.now, record: (event) => events.push(event) }
        });
        const payload: QRtcSignalingMessage = {
            channel: QRtcSignalingChannel.RtcSignal,
            type: QRtcSignalingMsgType.Signal,
            fromId: 'peer-1',
            toId: 'peer-2',
            sessionId: 'session-1',
            token: 'token-1',
            signalType: 'IceCandidate',
            connectionGeneration: 1,
            payload: { description: null, candidate: { candidate: 'private-candidate' } }
        };

        // Admission returns before its own send batch; wait for that batch to settle before asserting it.
        await transport.send(payload);
        await expect.poll(() => socket.sent).toHaveLength(1);
        const sent = decodePersistedALMessage(socket.sent[0]);
        expect(events).toContainEqual(expect.objectContaining({
            disposition: 'submission',
            signalType: 'IceCandidate',
            connectionGeneration: 1,
            localSessionId: sent.id.senderId,
            senderId: sent.id.senderId,
            msgId: sent.id.msgId,
            traceId: sent.id.traceId
        }));
        expect(JSON.stringify(events)).not.toMatch(/private-candidate|token-1|payload|offerId/);
        expect(sent.payload.typeId).toBe('rtc');
        expect(sent.id.senderId).toBe(payload.fromId);
        expect(JSON.parse(sent.payload.resource)).toEqual(payload);
        const rows = await Promise.all((await service.outbox.getAllKeys()).map((key) => service.outbox.getItem(key)));
        expect(rows.some((row) => row && isPendingALOutboundWork(row))).toBe(false);
        const canonical = rows.find((row) => row?.key.topicId === 'AL_OUTBOUND_MESSAGE');
        expect(canonical?.resource).toBe(socket.sent[0]);
        expect(wakes).toBe(0);
    });

    // Slice 2 step 2 of the live delivery plan sends a candidate straight to the socket and deletes this test.
    it('baseline of the outbox path: a candidate\'s send stores three outbox rows and returns before its socket write, which happens before any timer', async () => {
        // Timers are held until the last step: the first candidate below is written without one.
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const faults = createScriptedTransportFaultPort();
        const service = createSignalingQueueBox('session-1', faults);
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const socket = await openSignalingConnection(transport, createSignalingObservations().callbacks);
        const payloads = [createCandidateSignal('candidate-1'), createCandidateSignal('candidate-2')];
        const readWritten = () => socket.sent.map((frame) => JSON.parse(decodePersistedALMessage(frame).payload.resource));

        await transport.send(payloads[0]);

        await runTurnsUntil(() => socket.sent.length === 1);
        expect(readWritten()).toEqual([payloads[0]]);
        // The send does not wait for the write: with the socket holding the next frame back, the send still returns.
        faults.inject({
            faultId: 'held-write',
            carrier: 'ws',
            match: { controlType: undefined, typeId: 'rtc', msgId: undefined },
            action: { delayMs: WRITE_HELD_MS },
            remaining: 1
        });
        await transport.send(payloads[1]);
        await runTurnsUntil(() => faults.getObservations().length === 1);
        expect(faults.getObservations()).toEqual([{ faultId: 'held-write', carrier: 'ws', decision: 'delay' }]);
        expect(readWritten()).toEqual([payloads[0]]);
        // Each candidate's admission stored three rows in the outbox.
        expect(await readOutboxTopicIds(service)).toEqual([
            'AL_OUTBOUND',
            'AL_OUTBOUND',
            'AL_OUTBOUND_IDENTITY',
            'AL_OUTBOUND_IDENTITY',
            'AL_OUTBOUND_MESSAGE',
            'AL_OUTBOUND_MESSAGE'
        ]);
        await vi.advanceTimersByTimeAsync(WRITE_HELD_MS);
        expect(readWritten()).toEqual(payloads);
    });

    // Slice 2 step 2 makes a candidate's send on a closed socket end `failed`, `no-route`, in the calling turn, and
    // deletes this test.
    it('baseline of the outbox path: a candidate sent after its socket closed is accepted, never written, and its outbox rows are gone when its 30 s end', async () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const service = createSignalingQueueBox();
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const socket = await openSignalingConnection(transport, createSignalingObservations().callbacks);
        socket.disconnect(1006, 'network-lost');

        // The send returns as it does on an open socket: its caller is not told.
        await transport.send(createCandidateSignal('candidate-1'));

        await vi.advanceTimersByTimeAsync(29_999);
        expect(await readOutboxTopicIds(service)).toEqual(['AL_OUTBOUND', 'AL_OUTBOUND_IDENTITY', 'AL_OUTBOUND_MESSAGE']);
        await vi.advanceTimersByTimeAsync(1);
        expect(await readOutboxTopicIds(service)).toEqual([]);
        expect(TestWebSocket.instances.flatMap((instance) => instance.sent)).toEqual([]);
    });

    it('preserves the original submission error without exposing it to diagnostics', async () => {
        const service = createSignalingQueueBox();
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const events: RtcSignalingDiagnostics.Event[] = [];
        await openSignalingConnection(transport, createSignalingObservations().callbacks, {
            signalingDiagnostics: {
                nowEpochMs: Date.now,
                record: (event) => {
                    events.push(event);
                    throw new Error('observer failure');
                }
            }
        });
        const failure = new Error('sensitive context');
        vi.spyOn(service, 'enqueueOutboxIfAbsent').mockRejectedValue(failure);
        await expect(transport.send(createSignalingPayload())).rejects.toBe(failure);
        expect(events).toMatchObject([{ disposition: 'submission' }, { disposition: 'submission-error' }]);
        expect(JSON.stringify(events)).not.toContain(failure.message);
    });

    it('re-admits a rejected signal once, as the same message, and gives up when it never clears', async () => {
        const service = createSignalingQueueBox();
        const attempts: ALMessage[] = [];
        let verdicts: readonly ALDeliveryAdmissionVerdict[] = [
            { kind: 'unroutable', reason: 'rate-limited', detail: 'admission-under-test' },
            { kind: 'admitted', durable: true, queuedAttempts: 1 }
        ];
        vi.spyOn(service, 'enqueueOutboxIfAbsent').mockImplementation(async (message) => {
            attempts.push(message);
            const verdict = verdicts[attempts.length - 1] ?? { kind: 'failed', detail: 'admission-under-test' };
            return {
                verdict,
                message,
                entries: [],
                reason: 'admission-under-test',
                trackedReceiptAlgo: 'none'
            };
        });
        let wakes = 0;
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            // The first room that wants the peer can change before the retry.
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: `room-after-${attempts.length}` }),
            wakeOutbox: () => {
                wakes += 1;
            }
        });

        await transport.send(createSignalingPayload());

        // The retry is the same offer, not a new negotiation: the peer cannot produce another one.
        expect(attempts).toHaveLength(2);
        expect(attempts[1].id.msgId).toBe(attempts[0].id.msgId);
        expect(attempts.map((message) => readALTargetGroupRef(message)?.groupId)).toEqual(['room-after-0', 'room-after-0']);
        expect(JSON.parse(attempts[1].payload.resource)).toEqual(JSON.parse(attempts[0].payload.resource));
        expect(JSON.parse(attempts[1].payload.resource)).toMatchObject({ signalType: 'Offer', offerId: 'offer-1' });
        expect(wakes).toBe(1);

        attempts.length = 0;
        verdicts = [
            { kind: 'unroutable', reason: 'circuit-open', detail: 'admission-under-test' },
            { kind: 'unroutable', reason: 'circuit-open', detail: 'admission-under-test' }
        ];

        await expect(transport.send(createSignalingPayload())).rejects.toThrow('admission-under-test');

        expect(attempts).toHaveLength(2);
        expect(wakes).toBe(1);
    });

    it('retries a deferred admission verdict like an unroutable one, and succeeds once it admits', async () => {
        const service = createSignalingQueueBox();
        const attempts: ALMessage[] = [];
        const verdicts: readonly ALDeliveryAdmissionVerdict[] = [
            { kind: 'deferred', reason: 'not-yet-in-sync', detail: 'admission-under-test' },
            { kind: 'admitted', durable: true, queuedAttempts: 1 }
        ];
        vi.spyOn(service, 'enqueueOutboxIfAbsent').mockImplementation(async (message) => {
            attempts.push(message);
            const verdict = verdicts[attempts.length - 1] ?? { kind: 'failed', detail: 'admission-under-test' };
            return {
                verdict,
                message,
                entries: [],
                reason: 'admission-under-test',
                trackedReceiptAlgo: 'none'
            };
        });
        let wakes = 0;
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' }),
            wakeOutbox: () => {
                wakes += 1;
            }
        });

        await transport.send(createSignalingPayload());

        expect(attempts).toHaveLength(2);
        expect(wakes).toBe(1);
    });

    it('throws a signal the admission will never clear without spending a retry on it', async () => {
        const service = createSignalingQueueBox();
        const attempts: ALMessage[] = [];
        vi.spyOn(service, 'enqueueOutboxIfAbsent').mockImplementation(async (message) => {
            attempts.push(message);
            const verdict: ALDeliveryAdmissionVerdict = { kind: 'superseded', detail: 'newer-signal-won' };
            return {
                verdict,
                message,
                entries: [],
                reason: 'newer-signal-won',
                trackedReceiptAlgo: 'none'
            };
        });
        let wakes = 0;
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' }),
            wakeOutbox: () => {
                wakes += 1;
            }
        });

        await expect(transport.send(createSignalingPayload())).rejects.toThrow('newer-signal-won');

        expect(attempts).toHaveLength(1);
        expect(wakes).toBe(0);
    });

    it('sends a signal that names the room that asks for the connection', async () => {
        const service = createSignalingQueueBox();
        const room: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'shared-room' };
        const asked: string[] = [];
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: (peerId) => {
                asked.push(peerId);
                return room;
            }
        });
        const socket = await openSignalingConnection(transport, createSignalingObservations().callbacks);

        await transport.send(createSignalingPayload());

        await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
        expect(asked).toEqual(['peer-2']);
        expect(decodePersistedALMessage(socket.sent[0]!).targets).toEqual({ mode: 'unicast', toPeerId: 'peer-2', groupRef: room });
    });

    it('sends no signal for a peer none of its rooms allows dialing, as a signal that was never admitted', async () => {
        const service = createSignalingQueueBox();
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => undefined
        });

        const failure = await transport.send(createSignalingPayload()).catch((caught: Error) => caught);

        expect(failure).toBeInstanceOf(Error);
        expect(toQRtcSignalingAdmission(failure as Error)).toEqual({ outcome: 'never-admitted' });
        expect(await service.outbox.getAllKeys()).toEqual([]);
    });

    it('queues signaling while disconnected as volatile work without waking the outbox, and refuses a closed service', async () => {
        const service = createSignalingQueueBox();
        let wakes = 0;
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' }),
            wakeOutbox: () => {
                wakes += 1;
            }
        });
        const payload = createSignalingPayload();

        await transport.send(payload);

        expect(wakes).toBe(0);
        const keys = await service.outbox.getAllKeys();
        const rows = await Promise.all(keys.map((key) => service.outbox.getItem(key)));
        const entry = rows.find((row) => row?.key.topicId === 'AL_OUTBOUND_MESSAGE');
        expect(rows.some((row) => row?.key.topicId === 'AL_OUTBOUND' && isPendingALOutboundWork(row))).toBe(true);
        if (!entry) {
            throw new Error('Accepted signaling must be present in the outbox');
        }
        const sent = decodePersistedALMessage(entry.resource);
        expect(sent.payload.typeId).toBe('rtc');
        expect(sent.id.senderId).toBe(payload.fromId);
        expect(JSON.parse(sent.payload.resource)).toEqual(payload);

        service.close(1000, 'test-disconnect');
        await expect(transport.send(payload)).rejects.toThrow();
        expect(wakes).toBe(0);
        expect(await service.outbox.getAllKeys()).toEqual(keys);
    });
});

/** The topic of each row the page's outbox holds, sorted. */
async function readOutboxTopicIds(service: WsQueueBoxClientService): Promise<readonly string[]> {
    const rows = await Promise.all((await service.outbox.getAllKeys()).map((key) => service.outbox.getItem(key)));
    return rows.map((row) => row?.key.topicId ?? '').sort();
}

function createSignalingObservations(): SignalingObservations {
    const lifecycle: string[] = [];
    const messages: ALMessage[] = [];
    return {
        lifecycle,
        messages,
        callbacks: {
            onOpen: async (sessionId, token) => {
                lifecycle.push(`open:${sessionId}:${token}`);
            },
            onClose: async (sessionId, token) => {
                lifecycle.push(`close:${sessionId}:${token}`);
            },
            onError: async (_sessionId, _token, message) => {
                lifecycle.push(`error:${message}`);
            },
            onMessage: async (_sessionId, _token, message) => {
                messages.push(message);
            }
        }
    };
}

function createSignalingPayload(): QRtcSignalingMessage {
    return {
        channel: QRtcSignalingChannel.RtcSignal,
        type: QRtcSignalingMsgType.Signal,
        fromId: 'peer-1',
        toId: 'peer-2',
        sessionId: 'session-1',
        token: 'token-1',
        signalType: QRtcSignalingType.Offer,
        offerId: 'offer-1',
        connectionGeneration: 1,
        payload: { description: { type: 'offer', sdp: 'offer' }, candidate: null }
    };
}

function createCandidateSignal(candidate: string): QRtcSignalingMessage {
    return {
        channel: QRtcSignalingChannel.RtcSignal,
        type: QRtcSignalingMsgType.Signal,
        fromId: 'peer-1',
        toId: 'peer-2',
        sessionId: 'session-1',
        token: 'token-1',
        signalType: 'IceCandidate',
        connectionGeneration: 1,
        payload: { description: null, candidate: { candidate } }
    };
}

function createEnvelope(typeId: string, payload: object): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: newALEventRoute(typeId, 'session-1'),
        toPeerId: 'session-1',
        typeId,
        resource: payload
    });
}
