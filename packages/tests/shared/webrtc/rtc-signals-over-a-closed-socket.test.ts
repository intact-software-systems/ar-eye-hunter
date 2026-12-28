import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { MAX_HELD_RTC_ICE_CANDIDATES } from '@shared/webrtc/flush-rtc-ice-candidate-queue.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';
import { QRtcSignalingAdmissionError } from '@shared/webrtc/qrtc-signaling-admission.ts';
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

/** A page's connection service on the real signaling transport, with a socket the test opens and closes. */
interface Page {
    readonly service: WebRtcConnectionService;
    readonly peerId: string;
    /** Whether the page takes a new peer from an inbound signal; while false it holds the peer's signals. */
    readonly admission: { isOpen: boolean; };
    openSocket(): Promise<TestWebSocket>;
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
            {
                sessionId: OFFERING,
                token: 'token',
                peerSessionId: ANSWERING,
                iceCandidates: { iceServers: [], expiresAtEpochMs: 2_000_000 },
                isPolite: false,
                connectionGeneration: 1
            },
            new DeterministicRtcOfferIds()
        );
        connection.connect();
        const native = runtime.createdConnections[0]!;
        const sending = native.onicecandidate?.call(native, new NativeIceCandidateEvent('old-candidate'));
        connection.reset();
        connection.connect();
        refusal.reject(
            new QRtcSignalingAdmissionError({ kind: 'unroutable', reason: 'no-route', detail: 'closed' }, 'signal-1', 'closed')
        );
        await sending;

        connection.sendUnwrittenSignals();

        expect(sent).toHaveLength(1);
        connection.reset();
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

async function openPage(sessionId: string, peerId: string): Promise<Page> {
    const queueBox = createSignalingQueueBox(sessionId);
    const admission = { isOpen: true };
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
            createOfferId: new DeterministicRtcOfferIds().createOfferId,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            readServerExpiryEpochMs: Date.now,
            firstConnectionGeneration: 1,
            peerAdmission: {
                ...UNGATED_TEST_PEER_ADMISSION,
                decideInbound: () => admission.isOpen ? 'allow' : 'retry'
            }
        }
    );
    onTestFinished(() => {
        service.closeHeldInboundSignals();
        service.removePeerIfPresent(peerId);
    });
    let isSignalerConnected = false;
    return {
        service,
        peerId,
        admission,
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
function readSignals({ sent }: TestWebSocket): readonly string[] {
    return sent.map((frame) => {
        const { signalType, payload }: QRtcSignalingMessage = JSON.parse(decodePersistedALMessage(frame).payload.resource);
        return payload.candidate?.candidate ?? signalType;
    });
}
