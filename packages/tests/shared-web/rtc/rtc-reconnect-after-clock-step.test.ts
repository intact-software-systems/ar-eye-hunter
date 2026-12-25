import { expect, it, onTestFinished, vi } from 'vitest';

import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { initialiseRtcConnectionService } from '@shared-web/browser/rtc/initialise-browser-rtc-runtime.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import '../../setup-browser-indexeddb.ts';
import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    SimulatedNativeRtcPeerConnection,
    type NativeRtcConnectionFixture,
    type NativeRtcRuntime
} from '../../shared/native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../../shared/ungated-test-peer-admission.ts';

const RETURNING = 'a-returning-page';
const STAYING = 'z-staying-page';
const DEVICE_START_MS = 1_000_000;
const SERVER_START_MS = 500_000;

interface ServerTimeReading {
    readonly earliestEpochMs: number;
    readonly latestEpochMs: number;
}

it.each([
    { name: 'its device clock kept running', deviceStepMs: 0, awayMs: 5_000, firstUncertaintyMs: 0 },
    { name: 'its device clock went back', deviceStepMs: -20_000, awayMs: 5_000, firstUncertaintyMs: 0 },
    { name: 'less time than its first reading of the server time was uncertain by', deviceStepMs: 0, awayMs: 300, firstUncertaintyMs: 900 }
])('gets an answer from the page that stayed when it reconnects after $name', async ({ deviceStepMs, awayMs, firstUncertaintyMs }) => {
    vi.useFakeTimers({ now: DEVICE_START_MS });
    const nativeRuntime = installNativeRtcRuntime();
    onTestFinished(() => {
        nativeRuntime.dispose();
        vi.useRealTimers();
    });
    const staying = await createStayingPage(nativeRuntime);
    const firstOffer = await offerFromNewConnect({
        earliestEpochMs: SERVER_START_MS,
        latestEpochMs: SERVER_START_MS + firstUncertaintyMs
    });
    await staying.receive(firstOffer);
    expect(staying.sentSignals.filter((signal) => signal.signalType === 'Answer')).toHaveLength(1);

    vi.setSystemTime(DEVICE_START_MS + awayMs + deviceStepMs);
    const returnOffer = await offerFromNewConnect({
        earliestEpochMs: SERVER_START_MS + awayMs,
        latestEpochMs: SERVER_START_MS + awayMs
    });
    await staying.receive(returnOffer);

    expect(staying.sentSignals.filter((signal) => signal.signalType === 'Answer')).toEqual([
        expect.objectContaining({ offerId: firstOffer.offerId }),
        expect.objectContaining({ offerId: returnOffer.offerId })
    ]);
});

async function createStayingPage(nativeRuntime: NativeRtcRuntime): Promise<NativeRtcConnectionFixture> {
    const staying = createNativeRtcConnectionFixture(
        {
            sessionId: STAYING,
            token: 'fixture-token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: 10_000_000 },
            dataChannelName: 'test',
            rtcSignalingTopicId: 'rtc'
        },
        nativeRuntime,
        { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
    );
    onTestFinished(() => staying.dispose());
    await staying.service.connectSignaler();
    return staying;
}

/** Builds the browser's RTC runtime as each connect of a page does, and answers the first offer it sends. */
async function offerFromNewConnect(serverTime: ServerTimeReading): Promise<Extract<QRtcSignalingMessage, { signalType: 'Offer'; }>> {
    const socket = new JsonWebSocketClient('ws://rtc-fixture.invalid', createPassThroughTransportFaultPort());
    vi.spyOn(socket, 'connect').mockResolvedValue();
    const queueBox = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(),
        socket,
        sessionId: RETURNING,
        serverPeerId: 'server'
    });
    const { webRtcConnectionService: service } = await initialiseRtcConnectionService({
        creationEpochMs: () => serverTime.earliestEpochMs,
        readServerExpiryEpochMs: () => serverTime.latestEpochMs,
        resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' }),
        webSocketQueueBox: queueBox,
        qboxEngine: new InboxOutboxEngine(),
        clientData: { clientId: RETURNING, sessionId: RETURNING, isOnline: true },
        iceCandidates: { iceServers: [], expiresAtEpochMs: 10_000_000 },
        dataChannelName: 'test',
        rtcSignalingTopicId: 'rtc',
        faultPort: toRallarDiagnosticsPorts(undefined).transportFaultPort,
        rtcCaptureConfiguration: { mode: 'off', origin: 'step' },
        connectionId: { status: 'observed', value: 'connection' },
        peerAdmission: UNGATED_TEST_PEER_ADMISSION
    });
    onTestFinished(async () => {
        service.disconnectPeer(STAYING);
        await queueBox.close();
    });
    const sent: QRtcSignalingMessage[] = [];
    vi.spyOn(service.signaler, 'send').mockImplementation(async (signal) => {
        sent.push(signal);
    });
    service.ensurePeerConnectionStarted(STAYING, true);
    const native = service.readPeer(STAYING)?.connection.status.pc;
    if (!(native instanceof SimulatedNativeRtcPeerConnection)) {
        throw new Error('Expected a simulated native connection.');
    }
    await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
    const offer = sent.find((signal) => signal.signalType === 'Offer');
    if (offer?.signalType !== 'Offer') {
        throw new Error('The connect sent no offer.');
    }
    return offer;
}
