import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { expect, it, onTestFinished, vi } from 'vitest';

import { createNativeRtcConnectionFixture, installNativeRtcRuntime, type NativeRtcConnectionFixture } from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';

async function offer(sender: NativeRtcConnectionFixture) {
    sender.service.ensurePeerConnectionStarted('z', true);
    const pc = sender.nativePeer('z');
    await pc.onnegotiationneeded?.call(pc, new Event('negotiationneeded'));
    const signal = sender.sentSignals.at(-1);
    if (signal?.signalType !== 'Offer') {
        throw new Error('Missing native offer');
    }
    return signal;
}

async function pair(receiverTimeout = true) {
    vi.useFakeTimers({ now: 1000 });
    const runtime = installNativeRtcRuntime();
    function create(sessionId: string) {
        return createNativeRtcConnectionFixture(
            {
                sessionId,
                token: 'token',
                dataChannelName: 'room',
                rtcSignalingTopicId: 'rtc',
                iceCandidates: { iceServers: [], expiresAtEpochMs: 100000 },
                peerConnectionAttemptBudget: { enabled: true, maxAttempts: 6, maxTotalDurationMs: 180000, cooldownMs: 30000 },
                peerEstablishmentTimeout: { enabled: sessionId === 'a' || receiverTimeout, timeoutMs: 30000 }
            },
            runtime,
            { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
        );
    }
    const sender = create('a');
    const receiver = create('z');
    onTestFinished(() => {
        sender.dispose();
        receiver.dispose();
        runtime.dispose();
        vi.useRealTimers();
    });
    await sender.service.connectSignaler();
    await receiver.service.connectSignaler();
    const initial = await offer(sender);
    await vi.advanceTimersByTimeAsync(2000);
    await receiver.receive(initial);
    const answering = receiver.nativePeer('a');
    const lost = receiver.sentSignals[0];
    expect(lost).toMatchObject({ signalType: 'Answer', offerId: initial.offerId });
    await vi.advanceTimersByTimeAsync(28000);
    expect(sender.service.readPeer('z')).toBeUndefined();
    return { sender, receiver, answering, initial, lost };
}

it.each([29600, 30400])('keeps the answering peer available when a replacement offer receives its answer at %i ms', async (age) => {
    const { sender, receiver, answering, initial, lost } = await pair();
    const retry = await offer(sender);
    expect(retry.connectionGeneration).toBeGreaterThan(initial.connectionGeneration);
    await receiver.receive(retry);
    const answer = receiver.sentSignals[1];
    expect(answer).toMatchObject({ signalType: 'Answer', offerId: retry.offerId, connectionGeneration: lost.connectionGeneration });
    const sending = sender.nativePeer('z');
    await sender.receive(lost);
    expect(sending.remoteDescription).toBeNull();
    await vi.advanceTimersByTimeAsync(age - 28000);
    await sender.receive(answer);
    expect(sending.remoteDescription?.type).toBe('answer');
    expect(answering.connectionState).not.toBe('closed');
    expect(receiver.nativePeer('a')).toBe(answering);
    answering.setConnected();
    sending.setConnected();
    await vi.advanceTimersByTimeAsync(31000);
    expect(sender.service.knownPeerIds()).toEqual(['z']);
    expect(receiver.service.knownPeerIds()).toEqual(['a']);
});

it('grants only one further window and leaves the attempt budget intact', async () => {
    const { sender, receiver, answering } = await pair();
    const retry = await offer(sender);
    const budget = receiver.service.peerConnectionAttemptDiagnostics('a');
    expect(budget).toBeDefined();
    await receiver.receive(retry);
    await vi.advanceTimersByTimeAsync(29000);
    expect(answering.connectionState).not.toBe('closed');
    await receiver.receive({ ...retry, offerId: 'third', connectionGeneration: retry.connectionGeneration + 1 });
    await vi.advanceTimersByTimeAsync(999);
    expect(receiver.service.peerConnectionAttemptDiagnostics('a')).toEqual(budget);
    expect(answering.connectionState).not.toBe('closed');
    await vi.advanceTimersByTimeAsync(1);
    expect(answering.connectionState).toBe('closed');
    expect(receiver.service.readPeer('a')).toBeUndefined();
    expect(receiver.service.peerConnectionAttemptDiagnostics('a')).toEqual(budget);
});

it('does not extend a setup for another offer on the same generation', async () => {
    const { receiver, answering, initial } = await pair();
    await receiver.receive({ ...initial, offerId: 'another' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(answering.connectionState).toBe('closed');
});

it('removes the renewed watch on explicit cleanup', async () => {
    const { sender, receiver, answering } = await pair();
    await receiver.receive(await offer(sender));
    const lifecycle: string[] = [];
    receiver.service.onRtcPeerLifecycleDo('cleanup', {
        onCreated: (peer) => lifecycle.push('created ' + peer.peerId),
        onDeleted: (peer) => lifecycle.push('deleted ' + peer.peerId),
        onConnectTimeout: (peer) => lifecycle.push('timed out ' + peer.peerId)
    });
    receiver.service.disconnectPeer('a');
    expect(answering.connectionState).toBe('closed');
    await vi.advanceTimersByTimeAsync(31000);
    expect(receiver.service.readPeer('a')).toBeUndefined();
    expect(lifecycle).toEqual(['deleted a']);
});

it('ignores a superseded offer and keeps the original deadline', async () => {
    const { receiver, answering, initial } = await pair();
    await receiver.receive({ ...initial, offerId: 'old', connectionGeneration: initial.connectionGeneration - 1 });
    expect(receiver.sentSignals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(answering.connectionState).toBe('closed');
});

it('does not renew for an impolite glare refusal even on a newer generation', async () => {
    const { receiver, answering, sender } = await pair();
    await answering.setLocalDescription({ type: 'offer' });
    await receiver.receive(await offer(sender));
    expect(receiver.sentSignals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(answering.connectionState).toBe('closed');
});

it('keeps the watchdog disabled across replacement offers', async () => {
    const { receiver, answering, sender } = await pair(false);
    await receiver.receive(await offer(sender));
    expect(receiver.sentSignals).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60000);
    expect(receiver.nativePeer('a')).toBe(answering);
    expect(answering.connectionState).not.toBe('closed');
});
