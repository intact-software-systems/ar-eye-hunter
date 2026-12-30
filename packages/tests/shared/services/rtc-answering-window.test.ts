import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import { expect, it, onTestFinished, vi } from 'vitest';

import { createNativeRtcConnectionFixture, installNativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';

const WINDOW_MS = 30_000;
const TOTAL_DURATION_MS = 180_000;

/** The page with the higher id offers and creates the data channel; the other one answers, as in the browser. */
async function createPages({ maxPeerConnections = 10, cooldownMs = 30_000 } = {}) {
    vi.useFakeTimers({ now: 1_000 });
    const runtime = installNativeRtcRuntime();
    const createPage = (sessionId: string) =>
        createNativeRtcConnectionFixture(
            {
                sessionId,
                token: 'token',
                dataChannelName: 'room',
                maxPeerConnections,
                rtcSignalingTopicId: 'rtc',
                iceCandidates: { iceServers: [], expiresAtEpochMs: 10_000_000 },
                peerConnectionAttemptBudget: {
                    enabled: true,
                    maxAttempts: 6,
                    maxTotalDurationMs: TOTAL_DURATION_MS,
                    cooldownMs
                },
                peerEstablishmentTimeout: { enabled: true, timeoutMs: WINDOW_MS }
            },
            runtime,
            { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
        );
    const offering = createPage('z');
    const answering = createPage('a');
    onTestFinished(() => {
        offering.dispose();
        answering.dispose();
        runtime.dispose();
        vi.useRealTimers();
    });
    await offering.service.connectSignaler();
    await answering.service.connectSignaler();
    const createOffer = async (): Promise<Extract<QRtcSignalingMessage, { signalType: 'Offer'; }>> => {
        offering.service.disconnectPeer('a');
        offering.service.ensurePeerConnectionStarted('a');
        const native = offering.nativePeer('a');
        await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
        const signal = offering.sentSignals.at(-1);
        if (signal?.signalType !== 'Offer') {
            throw new Error('Missing native offer');
        }
        return signal;
    };
    return { answering, createOffer };
}

it('gives the first offer a full window when it reaches an attempt that is about to run out', async () => {
    const { answering, createOffer } = await createPages();
    answering.service.ensurePeerConnectionStarted('z');
    const waiting = answering.nativePeer('z');
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 10);
    await answering.receive(await createOffer());
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 1);
    expect(answering.nativePeer('z')).toBe(waiting);
    expect(waiting.connectionState).not.toBe('closed');
    await vi.advanceTimersByTimeAsync(1);
    expect(waiting.connectionState).toBe('closed');
});

it('gives every later remote connection a full window on its fresh native connection', async () => {
    const { answering, createOffer } = await createPages();
    await answering.receive(await createOffer());
    const natives = [answering.nativePeer('z')];
    for (let replacement = 0; replacement < 3; replacement++) {
        await vi.advanceTimersByTimeAsync(WINDOW_MS - 10);
        await answering.receive(await createOffer());
        natives.push(answering.nativePeer('z'));
    }
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 1);
    expect(new Set(natives).size).toBe(4);
    expect(answering.nativePeer('z')).toBe(natives[3]);
    expect(natives[3]!.connectionState).not.toBe('closed');
    expect(answering.service.peerConnectionAttemptDiagnostics('z')?.attempts).toBe(1);
});

it('gives the last attempt of the budget its full window too', async () => {
    const { answering, createOffer } = await createPages();
    for (let attempt = 1; attempt < 6; attempt++) {
        answering.service.ensurePeerConnectionStarted('z');
        answering.nativePeer('z').close();
    }
    answering.service.ensurePeerConnectionStarted('z');
    expect(answering.service.peerConnectionAttemptDiagnostics('z')?.attempts).toBe(6);
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 10);
    await answering.receive(await createOffer());
    const current = answering.nativePeer('z');
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 1);
    expect(current.connectionState).not.toBe('closed');
});

it('keeps an offer that arrives in the cooldown for the peer that starts when the cooldown ends', async () => {
    const { answering, createOffer } = await createPages();
    for (let attempt = 1; attempt <= 6; attempt++) {
        answering.service.ensurePeerConnectionStarted('z');
        answering.nativePeer('z').close();
    }
    // The dial the budget refuses starts the cooldown, as the group manager's does.
    answering.service.ensurePeerConnectionStarted('z');
    await vi.advanceTimersByTimeAsync(1);
    const offer = await createOffer();
    await answering.receive(offer);
    expect(answering.service.readPeer('z')).toBeUndefined();

    await vi.advanceTimersByTimeAsync(29_999);
    answering.service.ensurePeerConnectionStarted('z');
    await vi.advanceTimersByTimeAsync(0);

    expect(answering.nativePeer('z').receivedDescriptions).toEqual([offer.payload.description]);
});

it('keeps an offer that arrives in a longer cooldown for 30 s, however often it is looked at', async () => {
    const { answering, createOffer } = await createPages({ cooldownMs: 45_000 });
    for (let attempt = 1; attempt <= 6; attempt++) {
        answering.service.ensurePeerConnectionStarted('z');
        answering.nativePeer('z').close();
    }
    answering.service.ensurePeerConnectionStarted('z');
    await answering.receive(await createOffer());

    await vi.advanceTimersByTimeAsync(45_000);
    answering.service.ensurePeerConnectionStarted('z');
    await vi.advanceTimersByTimeAsync(0);

    expect(answering.nativePeer('z').receivedDescriptions).toEqual([]);
});

it('keeps an offer that arrives in the cooldown while the page has its maximum number of peers', async () => {
    const { answering, createOffer } = await createPages({ maxPeerConnections: 1 });
    for (let attempt = 1; attempt <= 6; attempt++) {
        answering.service.ensurePeerConnectionStarted('z');
        answering.nativePeer('z').close();
    }
    answering.service.ensurePeerConnectionStarted('z');
    answering.service.ensurePeerConnectionStarted('y');
    expect(answering.service.knownPeerIds()).toEqual(['y']);
    await vi.advanceTimersByTimeAsync(1);
    const offer = await createOffer();
    await answering.receive(offer);

    await vi.advanceTimersByTimeAsync(29_999);
    answering.service.disconnectPeer('y');
    answering.service.ensurePeerConnectionStarted('z');
    await vi.advanceTimersByTimeAsync(0);

    expect(answering.nativePeer('z').receivedDescriptions).toEqual([offer.payload.description]);
});

it.each([29_900, 1_000])('bounds an unfinished peer when offers come every %i ms without end', async (offerEveryMs) => {
    const { answering, createOffer } = await createPages();
    const lives: number[] = [];
    const pauses: number[] = [];
    let changedAtEpochMs = Date.now();
    const measure = (durations: number[]) => {
        durations.push(Date.now() - changedAtEpochMs);
        changedAtEpochMs = Date.now();
    };
    answering.service.onRtcPeerLifecycleDo('lives', {
        onCreated: () => measure(pauses),
        onDeleted: () => measure(lives)
    });
    const endEpochMs = Date.now() + 1_800_000;
    while (Date.now() < endEpochMs) {
        await answering.receive(await createOffer());
        await vi.advanceTimersByTimeAsync(offerEveryMs);
    }
    expect(lives.length).toBeGreaterThan(5);
    expect(Math.min(...lives)).toBeGreaterThan(TOTAL_DURATION_MS);
    expect(Math.max(...lives)).toBeLessThanOrEqual(TOTAL_DURATION_MS + WINDOW_MS);
    expect(Math.min(...pauses.slice(1))).toBeGreaterThanOrEqual(30_000);
});
