import { expect, it, onTestFinished, vi } from 'vitest';

import { createBrowserRtcCapture } from '@shared-web/browser/rtc/create-browser-rtc-capture.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import { createNativeRtcConnectionFixture, installNativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';

it.each([
    { transitMs: 100, removed: false },
    { transitMs: 8_619, removed: true }
])('checks the original answering peer at answer application after $transitMs ms in transit', async ({ transitMs, removed }) => {
    vi.useFakeTimers();
    const runtime = installNativeRtcRuntime();
    const events: RtcSignalingDiagnostics.Event[] = [];
    const answerer = createEndpoint('z-peer');
    const offerer = createEndpoint('a-self');
    onTestFinished(() => {
        answerer.dispose();
        offerer.dispose();
        runtime.dispose();
        vi.useRealTimers();
    });
    await answerer.service.connectSignaler();
    await offerer.service.connectSignaler();

    // Replay the skewed cohort's late offer against a peer already near its 30 s deadline.
    const start = Date.now();
    answerer.service.ensurePeerConnectionStarted('a-self', false);
    const original = answerer.nativePeer('a-self');
    await vi.advanceTimersByTimeAsync(29_523);
    offerer.service.ensurePeerConnectionStarted('z-peer', true);
    const receiving = offerer.nativePeer('z-peer');
    await receiving.onnegotiationneeded?.call(receiving, new Event('negotiationneeded'));
    await vi.advanceTimersByTimeAsync(227);
    await answerer.receive(offerer.sentSignals[0]);
    const answer = answerer.sentSignals[0];
    expect(answer).toMatchObject({ signalType: 'Answer', offerId: 'offer-1' });
    expect(original.connectionState).not.toBe('closed');
    await vi.advanceTimersByTimeAsync(transitMs);
    await offerer.receive(answer);
    expect(receiving.remoteDescription?.type).toBe('answer');
    expect(original.connectionState === 'closed').toBe(removed);

    const created = events.find((event) => event.kind === 'native-signal-decision' && event.disposition === 'local-answer-description-returned');
    if (created?.kind !== 'native-signal-decision') {
        throw new Error('Missing native identity at answer creation');
    }
    expect(created).toMatchObject({
        offerId: 'offer-1',
        localSessionId: 'z-peer',
        nativeIdentity: { peerConnectionId: { status: 'observed' } }
    });
    if (removed) {
        expect(events).toContainEqual(expect.objectContaining({
            kind: 'service-peer-observation',
            localSessionId: 'z-peer',
            service: expect.objectContaining({
                stage: 'establishment-timeout',
                removalDisposition: 'original-removed',
                watchStartedAtEpochMs: start,
                watchTimedOutAtEpochMs: start + 30_000,
                native: expect.objectContaining({ identity: created.nativeIdentity })
            })
        }));
    }
    else {
        expect(answerer.nativePeer('a-self')).toBe(original);
    }
    expect(events).toContainEqual(expect.objectContaining({
        kind: 'native-signal-decision',
        disposition: 'remote-description-returned',
        signalType: 'Answer',
        offerId: 'offer-1',
        localSessionId: 'a-self',
        atEpochMs: start + 29_750 + transitMs
    }));

    function createEndpoint(sessionId: string) {
        const capture = createBrowserRtcCapture({
            configuration: { mode: 'native', origin: 'step' },
            connectionId: { status: 'observed', value: sessionId },
            nowEpochMs: Date.now,
            record: (event) => events.push(event)
        });
        return createNativeRtcConnectionFixture(
            {
                sessionId,
                token: 'test',
                dataChannelName: 'room',
                rtcSignalingTopicId: 'rtc',
                iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 },
                peerEstablishmentTimeout: { enabled: true, timeoutMs: 30_000 }
            },
            runtime,
            {
                faultPort: createPassThroughTransportFaultPort(),
                peerAdmission: UNGATED_TEST_PEER_ADMISSION,
                signalingDiagnostics: capture.diagnostics
            }
        );
    }
});
