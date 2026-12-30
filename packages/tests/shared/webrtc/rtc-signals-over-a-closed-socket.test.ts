import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { MAX_HELD_RTC_ICE_CANDIDATES } from '@shared/webrtc/flush-rtc-ice-candidate-queue.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';
import { QRtcSignalingAdmissionError, toQRtcSignalingAdmission } from '@shared/webrtc/qrtc-signaling-admission.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import { WsRtcSignalingTransportUsingWsQBox } from '@shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts';

import {
    installNativeRtcRuntime,
    NativeIceCandidateEvent,
    SimulatedNativeRtcPeerConnection,
    type NativeRtcRuntime
} from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';
import { DeterministicRtcOfferIds } from './deterministic-rtc-offer-ids.ts';
import { createSignalingQueueBox } from './ws-rtc-signaling-fixture.ts';

/** The greater session id makes the first offer. */
const OFFERING = 'z-page';
const ANSWERING = 'a-page';

const CONNECTION_INPUT: QRtcPeerConnection.InputDto = {
    sessionId: OFFERING,
    token: 'token',
    peerSessionId: ANSWERING,
    iceCandidates: { iceServers: [], expiresAtEpochMs: 2_000_000 },
    isPolite: false,
    connectionGeneration: 1
};

/** A page's connection service on the real signaling transport, with a socket the test opens and closes. */
interface Page {
    readonly service: WebRtcConnectionService;
    readonly peerId: string;
    /** Whether the page takes a new peer from an inbound signal; while false it holds the peer's signals. */
    readonly admission: { isOpen: boolean; };
    /** What the page's application hears of its peers, in order: a deletion, or a lost signal and why. */
    readonly heard: string[];
    openSocket(): Promise<TestWebSocket>;
}

type SocketState = 'open' | 'closed' | 'congested';

/** One connection of the offering page, on a transport whose socket the test sets. */
interface Link {
    readonly connection: QRtcPeerConnection;
    readonly native: SimulatedNativeRtcPeerConnection;
    readonly socket: { state: SocketState; };
    readonly sent: string[];
    readonly failures: string[];
}

let runtime: NativeRtcRuntime;

beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    vi.stubGlobal('WebSocket', TestWebSocket);
    runtime = installNativeRtcRuntime();
    onTestFinished(() => {
        runtime.dispose();
        TestWebSocket.instances.length = 0;
        vi.useRealTimers();
    });
});

describe('signals that met a closed socket', () => {
    it('go out once when it opens: the offer ahead of its candidates, also after its next copy met the closed socket too', async () => {
        const page = await openPage(OFFERING, ANSWERING);
        (await page.openSocket()).disconnect(1006, 'network-lost');
        await dial(page);
        await gather(page, 'candidate-1');
        await vi.advanceTimersByTimeAsync(2_000);
        await gather(page, 'candidate-2');

        const reopened = await page.openSocket();

        expect(readSignals(reopened)).toEqual(['Offer', 'candidate-1', 'candidate-2']);
        reopened.disconnect(1006, 'network-lost');
        expect(readSignals(await page.openSocket())).toEqual([]);
    });

    it('go out once when it opens: an answer ahead of its candidates', async () => {
        const offering = await openPage(OFFERING, ANSWERING);
        const answering = await openPage(ANSWERING, OFFERING);
        const offeringSocket = await offering.openSocket();
        const answeringSocket = await answering.openSocket();
        await dial(offering);
        relay(offeringSocket, answeringSocket);
        answeringSocket.disconnect(1006, 'network-lost');
        await vi.advanceTimersByTimeAsync(0);
        await gather(answering, 'candidate-1');

        expect(readSignals(await answering.openSocket())).toEqual(['Answer', 'candidate-1']);
    });

    it('go out to a peer whose own connection is interrupted when the socket opens', async () => {
        const page = await openPage(OFFERING, ANSWERING);
        const socket = await page.openSocket();
        await dial(page);
        socket.disconnect(1006, 'network-lost');
        await gather(page, 'candidate-1');
        nativeOf(page).connectionState = 'disconnected';

        expect(readSignals(await page.openSocket())).toEqual(['candidate-1']);
    });

    it('are dropped with their connection, and a new connection to the peer sends its own', async () => {
        const page = await openPage(OFFERING, ANSWERING);
        (await page.openSocket()).disconnect(1006, 'network-lost');
        await dial(page);
        await gather(page, 'old-candidate');
        page.service.removePeerIfPresent(ANSWERING);
        await dial(page);
        await gather(page, 'new-candidate');

        expect(readSignals(await page.openSocket())).toEqual(['Offer', 'new-candidate']);
    });

    it('are kept up to a bound, the newest of them', async () => {
        const page = await openPage(OFFERING, ANSWERING);
        const socket = await page.openSocket();
        await dial(page);
        socket.disconnect(1006, 'network-lost');
        for (let index = 0; index <= MAX_HELD_RTC_ICE_CANDIDATES; index += 1) {
            await gather(page, `candidate-${index}`);
        }

        const sent = readSignals(await page.openSocket());

        expect(sent).toHaveLength(MAX_HELD_RTC_ICE_CANDIDATES);
        expect(sent.at(0)).toBe('candidate-1');
        expect(sent.at(-1)).toBe(`candidate-${MAX_HELD_RTC_ICE_CANDIDATES}`);
    });

    it('do not pass to the next native connection when the refusal comes after the change', async () => {
        const refusal = Promise.withResolvers<void>();
        const sent: QRtcSignalingMessage[] = [];
        const connection = new QRtcPeerConnection(
            {
                send: async (signal) => {
                    sent.push(signal);
                    await refusal.promise;
                }
            },
            CONNECTION_INPUT,
            new DeterministicRtcOfferIds()
        );
        connection.connect();
        const native = runtime.createdConnections[0]!;
        const sending = native.onicecandidate?.call(native, new NativeIceCandidateEvent('old-candidate'));
        connection.reset();
        const failures: QRtcPeerConnection.SignalingFailure[] = [];
        connection.connect({ onSignalingFailed: (failure) => failures.push(failure) });
        refusal.reject(
            new QRtcSignalingAdmissionError({ kind: 'unroutable', reason: 'no-route', detail: 'closed' }, 'signal-1', 'closed')
        );
        await sending;

        connection.sendUnwrittenSignals();

        expect(sent).toHaveLength(1);
        expect(failures).toEqual([]);
        connection.reset();
    });

    it('do not pass to the native connection that replaces theirs for the other page that came back', async () => {
        const answering = await openPage(ANSWERING, OFFERING);
        const socket = await answering.openSocket();
        await connectFrom(1, socket);
        const returned = await openPage(OFFERING, ANSWERING, 2);
        const returnedSocket = await returned.openSocket();
        await dial(returned);
        socket.disconnect(1006, 'network-lost');
        await gather(answering, 'old-candidate');

        await answering.service.readPeer(OFFERING)?.connection.receiveSignal(readSignalMessages(returnedSocket)[0]);

        expect(readSignals(await answering.openSocket())).toEqual(['Answer']);
    });

    it('are an answer to a page that came back: its peer stays, and the answer goes out when the socket opens', async () => {
        const answering = await openPage(ANSWERING, OFFERING);
        const socket = await answering.openSocket();
        await connectFrom(1, socket);
        const peer = answering.service.readPeer(OFFERING);
        const returned = await openPage(OFFERING, ANSWERING, 2);
        const returnedSocket = await returned.openSocket();
        await dial(returned);

        relay(returnedSocket, socket);
        socket.disconnect(1006, 'network-lost');
        await vi.advanceTimersByTimeAsync(0);
        await gather(answering, 'candidate-1');
        const reopened = await answering.openSocket();

        expect(answering.heard).toEqual([]);
        expect(answering.service.readPeer(OFFERING)).toBe(peer);
        expect(readSignals(reopened)).toEqual(['Answer', 'candidate-1']);
        relay(reopened, returnedSocket);
        await vi.advanceTimersByTimeAsync(0);
        expect(nativeOf(returned).signalingState).toBe('stable');
    });

    it('are no failure for the application, and each is counted once', async () => {
        const page = await openPage(OFFERING, ANSWERING);
        (await page.openSocket()).disconnect(1006, 'network-lost');
        await dial(page);
        await gather(page, 'candidate-1');
        await gather(page, 'candidate-2');
        await page.openSocket();
        await vi.advanceTimersByTimeAsync(0);

        expect(page.heard).toEqual([]);
        expect(page.service.readPeer(ANSWERING)?.connection.readDiagnostics()).toMatchObject({
            outboundOfferCount: 1,
            outboundIceCandidateCount: 2,
            outboundSignalingErrorCount: 0
        });
    });

    it('are a failure for the application once they fall out over the bound: the offer first, which its next copy repairs', async () => {
        const page = await openPage(OFFERING, ANSWERING);
        (await page.openSocket()).disconnect(1006, 'network-lost');
        await dial(page);
        for (let index = 0; index <= MAX_HELD_RTC_ICE_CANDIDATES; index += 1) {
            await gather(page, `candidate-${index}`);
        }

        expect(page.heard).toEqual(['lost Offer: no-route', 'lost IceCandidate: no-route']);
        expect(page.service.readPeer(ANSWERING)?.connection.readDiagnostics().outboundSignalingErrorCount).toBe(2);
        const reopened = await page.openSocket();
        expect(readSignals(reopened).at(0)).toBe('candidate-1');
        await vi.advanceTimersByTimeAsync(2_000);
        expect(readSignals(reopened).at(-1)).toBe('Offer');
    });

    it('are a failure for the application when the open socket refuses them, and are not kept again', async () => {
        const link = createLink('closed');
        await negotiate(link);
        await gatherOn(link, 'candidate-1');

        link.socket.state = 'congested';
        link.connection.sendUnwrittenSignals();
        await vi.advanceTimersByTimeAsync(0);
        link.socket.state = 'open';
        link.connection.sendUnwrittenSignals();

        expect(link.failures).toEqual(['lost Offer: congested', 'lost IceCandidate: congested']);
        expect(link.sent).toEqual([]);
    });

    it('are no failure when only a copy of an offer that went out is refused by the open socket', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const link = createLink('open');
        await negotiate(link);
        link.socket.state = 'closed';
        await vi.advanceTimersByTimeAsync(2_000);

        link.socket.state = 'congested';
        link.connection.sendUnwrittenSignals();
        await vi.advanceTimersByTimeAsync(0);

        expect(link.failures).toEqual([]);
    });

    it('leave out an offer that was answered meanwhile, and keep the offer after it', async () => {
        const link = createLink('closed');
        await negotiate(link);
        await gatherOn(link, 'candidate-1');
        await link.connection.receiveSignal({
            signalType: 'Answer',
            offerId: 'offer-1',
            connectionGeneration: 1,
            payload: { description: { type: 'answer', sdp: 'answer-sdp' }, candidate: null }
        });
        await negotiate(link);
        await gatherOn(link, 'candidate-2');

        link.socket.state = 'open';
        link.connection.sendUnwrittenSignals();

        expect(link.sent).toEqual(['candidate-1', 'offer-2', 'candidate-2']);
    });

    it('reach a page that does not take the peer yet in order, wait there, and connect the pair once it does', async () => {
        const offering = await openPage(OFFERING, ANSWERING);
        const answering = await openPage(ANSWERING, OFFERING);
        const answeringSocket = await answering.openSocket();
        answering.admission.isOpen = false;
        (await offering.openSocket()).disconnect(1006, 'network-lost');
        await dial(offering);
        await gather(offering, 'candidate-1');
        await gather(offering, 'candidate-2');

        const reopened = await offering.openSocket();
        relay(reopened, answeringSocket);
        await vi.advanceTimersByTimeAsync(0);
        expect(answering.service.knownPeerIds()).toEqual([]);

        answering.admission.isOpen = true;
        answering.service.releaseHeldInboundSignals();
        await vi.advanceTimersByTimeAsync(0);
        expect(nativeOf(answering).receivedDescriptions).toEqual([{ type: 'offer', sdp: 'offer-sdp' }]);
        expect(nativeOf(answering).receivedCandidates).toEqual([{ candidate: 'candidate-1' }, { candidate: 'candidate-2' }]);
        expect(readSignals(answeringSocket)).toEqual(['Answer']);

        relay(answeringSocket, reopened);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(nativeOf(offering).receivedDescriptions).toEqual([{ type: 'answer', sdp: 'answer-sdp' }]);
        expect(readSignals(reopened)).toEqual(['Offer', 'candidate-1', 'candidate-2']);
    });
});

describe('a signal that met a congested socket', () => {
    it('is lost and not kept, and the application hears of it', async () => {
        const link = createLink('congested');
        await gatherOn(link, 'candidate-1');

        link.socket.state = 'open';
        link.connection.sendUnwrittenSignals();

        expect(link.sent).toEqual([]);
        expect(link.failures).toEqual(['lost IceCandidate: congested']);
    });

    it('is an answer to a page that came back: its peer stays, and the next copy of the offer gets the answer', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const answering = await openPage(ANSWERING, OFFERING);
        const socket = await answering.openSocket();
        await connectFrom(1, socket);
        const peer = answering.service.readPeer(OFFERING);
        const answeredCount = socket.sent.length;
        const returned = await openPage(OFFERING, ANSWERING, 2);
        const returnedSocket = await returned.openSocket();
        await dial(returned);
        socket.bufferedAmount = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES;
        relay(returnedSocket, socket);
        await vi.advanceTimersByTimeAsync(0);
        expect(answering.heard).toEqual(['lost Answer: congested']);

        socket.bufferedAmount = 0;
        await vi.advanceTimersByTimeAsync(2_000);
        relay(returnedSocket, socket);
        await vi.advanceTimersByTimeAsync(0);

        expect(answering.service.readPeer(OFFERING)).toBe(peer);
        expect(nativeOf(answering).receivedDescriptions).toHaveLength(1);
        expect(readSignals(socket).slice(answeredCount)).toEqual(['Answer']);
    });
});

/** Each later `generation` is the page after a reload, with offer ids of its own. */
async function openPage(sessionId: string, peerId: string, generation = 1): Promise<Page> {
    const queueBox = createSignalingQueueBox(sessionId);
    const admission = { isOpen: true };
    const offerIds = new DeterministicRtcOfferIds();
    const heard: string[] = [];
    const service = new WebRtcConnectionService(
        new WsRtcSignalingTransportUsingWsQBox(queueBox, 'rtc', {
            creationEpochMs: Date.now,
            resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
        }),
        {
            sessionId,
            token: 'token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: 2_000_000 },
            dataChannelName: 'room',
            rtcSignalingTopicId: 'rtc'
        },
        {
            faultPort: createPassThroughTransportFaultPort(),
            createOfferId: () => `page-${generation}-${offerIds.createOfferId()}`,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            readServerExpiryEpochMs: Date.now,
            firstConnectionGeneration: generation,
            peerAdmission: {
                ...UNGATED_TEST_PEER_ADMISSION,
                decideInbound: () => admission.isOpen ? 'allow' : 'retry'
            }
        }
    );
    service.onRtcPeerLifecycleDo('test', {
        onCreated: () => {},
        onDeleted: () => heard.push('deleted'),
        onSignalingFailed: (_peer, failure) => heard.push(describeLoss(failure))
    });
    onTestFinished(() => {
        service.closeHeldInboundSignals();
        service.removePeerIfPresent(peerId);
    });
    let isSignalerConnected = false;
    return {
        service,
        peerId,
        admission,
        heard,
        openSocket: async () => {
            const connecting = isSignalerConnected ? queueBox.socket.connect() : service.connectSignaler();
            isSignalerConnected = true;
            await Promise.resolve();
            const socket = TestWebSocket.instances.at(-1)!;
            socket.open();
            await connecting;
            return socket;
        }
    };
}

/** Connects a first offering page, of this generation, to the page on `answeringSocket`. */
async function connectFrom(generation: number, answeringSocket: TestWebSocket): Promise<void> {
    const offering = await openPage(OFFERING, ANSWERING, generation);
    const offeringSocket = await offering.openSocket();
    await dial(offering);
    relay(offeringSocket, answeringSocket);
    await vi.advanceTimersByTimeAsync(0);
    relay(answeringSocket, offeringSocket);
    await vi.advanceTimersByTimeAsync(0);
    expect(nativeOf(offering).signalingState).toBe('stable');
}

function createLink(state: SocketState): Link {
    const socket = { state };
    const sent: string[] = [];
    const failures: string[] = [];
    const connection = new QRtcPeerConnection(
        {
            send: async (signal) => {
                if (socket.state !== 'open') {
                    throw new QRtcSignalingAdmissionError(
                        socket.state === 'closed'
                            ? { kind: 'unroutable', reason: 'no-route', detail: 'closed' }
                            : { kind: 'refused', reason: 'congested', detail: 'congested' },
                        'signal',
                        socket.state
                    );
                }
                sent.push(signal.signalType === 'IceCandidate' ? signal.payload.candidate.candidate ?? '' : signal.offerId);
            }
        },
        CONNECTION_INPUT,
        new DeterministicRtcOfferIds()
    );
    connection.connect({ onSignalingFailed: (failure) => failures.push(describeLoss(failure)) });
    onTestFinished(() => {
        connection.reset();
    });
    return { connection, native: runtime.createdConnections.at(-1)!, socket, sent, failures };
}

async function negotiate({ native }: Link): Promise<void> {
    await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
}

async function gatherOn({ native }: Link, candidate: string): Promise<void> {
    await native.onicecandidate?.call(native, new NativeIceCandidateEvent(candidate));
}

function describeLoss({ signalType, error }: QRtcPeerConnection.SignalingFailure): string {
    const admission = toQRtcSignalingAdmission(error);
    const verdict = admission.outcome === 'rejected' ? admission.verdict : undefined;
    return `lost ${signalType}: ${verdict && 'reason' in verdict ? verdict.reason : admission.outcome}`;
}

async function dial(page: Page): Promise<void> {
    page.service.ensurePeerConnectionStarted(page.peerId);
    const native = nativeOf(page);
    await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
}

async function gather(page: Page, candidate: string): Promise<void> {
    const native = nativeOf(page);
    await native.onicecandidate?.call(native, new NativeIceCandidateEvent(candidate));
}

function nativeOf({ service, peerId }: Page): SimulatedNativeRtcPeerConnection {
    const native = service.readPeer(peerId)?.connection.status.pc;
    if (!(native instanceof SimulatedNativeRtcPeerConnection)) {
        throw new Error(`No native connection for ${peerId}`);
    }
    return native;
}

/** Hands on every frame `from` was written, as the server does. */
function relay(from: TestWebSocket, to: TestWebSocket): void {
    for (const frame of from.sent) {
        to.receive(frame);
    }
}

/** What each frame of the socket carries: the candidate, or the kind of any other signal. */
function readSignals(socket: TestWebSocket): readonly string[] {
    return readSignalMessages(socket).map(({ signalType, payload }) => payload.candidate?.candidate ?? signalType);
}

function readSignalMessages({ sent }: TestWebSocket): readonly QRtcSignalingMessage[] {
    return sent.map((frame) => JSON.parse(decodePersistedALMessage(frame).payload.resource));
}
