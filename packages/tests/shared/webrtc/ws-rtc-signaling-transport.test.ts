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
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES } from '@shared/services/ws-queue-box-client-service.ts';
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

describe('WsRtcSignalingTransportUsingWsQBox', () => {
    it('reports socket lifecycle and receives only matching messages through queue-box routing', async () => {
        const service = createSignalingQueueBox();
        const observations = createSignalingObservations();
        const ignoredMessages: ALMessage[] = [];
        service.onAllInboxMessagesDo({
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

    it.each([
        createSignalingPayload(),
        createAnswerSignal(),
        createCandidateSignal('private-candidate')
    ])('writes a signal of kind $signalType to its open socket in the calling turn, and stores nothing', async (payload) => {
        vi.useFakeTimers({ now: 1_000_000 });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const service = createSignalingQueueBox();
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const events: RtcSignalingDiagnostics.Event[] = [];
        const socket = await openSignalingConnection(transport, createSignalingObservations().callbacks, {
            signalingDiagnostics: { nowEpochMs: Date.now, record: (event) => events.push(event) }
        });

        const sending = transport.send(payload);

        expect(socket.sent).toHaveLength(1);
        await sending;
        const sent = decodePersistedALMessage(socket.sent[0]);
        expect(sent.payload.typeId).toBe('rtc');
        expect(sent.id.senderId).toBe(payload.fromId);
        expect(sent.constraints).toEqual({ expiresAtMs: 1_030_000 });
        expect(JSON.parse(sent.payload.resource)).toEqual(payload);
        expect(await service.outbox.getAllKeys()).toEqual([]);
        const observed = {
            signalType: payload.signalType,
            connectionGeneration: 1,
            localSessionId: sent.id.senderId,
            senderId: sent.id.senderId,
            msgId: sent.id.msgId,
            traceId: sent.id.traceId
        };
        expect(events).toEqual([
            expect.objectContaining({ ...observed, disposition: 'submission' }),
            expect.objectContaining({ ...observed, disposition: 'admission', admission: 'admitted' })
        ]);
        expect(JSON.stringify(events)).not.toMatch(/private-candidate|token-1|payload/);
    });

    it.each([
        createSignalingPayload(),
        createAnswerSignal(),
        createCandidateSignal('candidate-1')
    ])('fails a signal of kind $signalType with no-route while its socket is closed, and never writes it', async (payload) => {
        const service = createSignalingQueueBox();
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const socket = await openSignalingConnection(transport, createSignalingObservations().callbacks);
        socket.disconnect(1006, 'network-lost');

        const failure = await transport.send(payload).catch((caught: Error) => caught);

        expect(toQRtcSignalingAdmission(failure as Error)).toMatchObject({
            outcome: 'rejected',
            verdict: { kind: 'unroutable', reason: 'no-route' }
        });
        expect(await service.outbox.getAllKeys()).toEqual([]);
        const reopening = service.socket.connect();
        await Promise.resolve();
        TestWebSocket.instances.at(-1)?.open();
        await reopening;
        await transport.send(createCandidateSignal('after'));
        expect(TestWebSocket.instances.flatMap(({ sent }) => sent).map(readSentPayload)).toEqual([createCandidateSignal('after')]);
    });

    it('fails a signal with no-route once its service is closed, and stores nothing', async () => {
        const service = createSignalingQueueBox();
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const socket = await openSignalingConnection(transport, createSignalingObservations().callbacks);
        await service.close();

        const failure = await transport.send(createSignalingPayload()).catch((caught: Error) => caught);

        expect(toQRtcSignalingAdmission(failure as Error)).toMatchObject({
            outcome: 'rejected',
            verdict: { kind: 'unroutable', reason: 'no-route' }
        });
        expect(socket.sent).toEqual([]);
        expect(await service.outbox.getAllKeys()).toEqual([]);
    });

    it('refuses a signal over the payload limit, and one for a socket with too much unsent', async () => {
        const service = createSignalingQueueBox();
        const transport = new WsRtcSignalingTransportUsingWsQBox(service, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        });
        const events: RtcSignalingDiagnostics.Event[] = [];
        const socket = await openSignalingConnection(transport, createSignalingObservations().callbacks, {
            signalingDiagnostics: { nowEpochMs: Date.now, record: (event) => events.push(event) }
        });
        const readVerdict = async (payload: QRtcSignalingMessage) => {
            const failure = await transport.send(payload).catch((caught: Error) => caught);
            const admission = toQRtcSignalingAdmission(failure as Error);
            return admission.outcome === 'rejected' ? admission.verdict : admission;
        };

        expect(await readVerdict(createCandidateSignal('x'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes))))
            .toMatchObject({ kind: 'failed', detail: 'AL payload exceeds the byte limit' });
        socket.bufferedAmount = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES;
        expect(await readVerdict(createSignalingPayload())).toMatchObject({ kind: 'refused', reason: 'congested' });
        expect(socket.sent).toEqual([]);
        expect(events).toMatchObject([
            { disposition: 'submission' },
            { disposition: 'admission', admission: 'failed' },
            { disposition: 'submission' },
            { disposition: 'admission', admission: 'refused' }
        ]);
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
        vi.spyOn(service, 'sendLive').mockImplementation(() => {
            throw failure;
        });
        await expect(transport.send(createSignalingPayload())).rejects.toBe(failure);
        expect(events).toMatchObject([{ disposition: 'submission' }, { disposition: 'submission-error' }]);
        expect(JSON.stringify(events)).not.toContain(failure.message);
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
});

function readSentPayload(frame: string): QRtcSignalingMessage {
    return JSON.parse(decodePersistedALMessage(frame).payload.resource);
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

function createAnswerSignal(): QRtcSignalingMessage {
    return {
        channel: QRtcSignalingChannel.RtcSignal,
        type: QRtcSignalingMsgType.Signal,
        fromId: 'peer-1',
        toId: 'peer-2',
        sessionId: 'session-1',
        token: 'token-1',
        signalType: QRtcSignalingType.Answer,
        offerId: 'offer-1',
        connectionGeneration: 1,
        payload: { description: { type: 'answer', sdp: 'answer' }, candidate: null }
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
