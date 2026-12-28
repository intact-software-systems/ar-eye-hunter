import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { MAX_HELD_RTC_ICE_CANDIDATES } from '@shared/webrtc/flush-rtc-ice-candidate-queue.ts';
import { HELD_INBOUND_RTC_SIGNAL_RECHECK_MS } from '@shared/webrtc/held-inbound-rtc-signals.ts';
import type {
    QRtcSignalingMessage,
    QRtcSignalingTransport,
    QRtcSignalingTransportInput
} from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import { installNativeRtcRuntime, type NativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';
import { DeterministicRtcOfferIds } from '../webrtc/deterministic-rtc-offer-ids.ts';

interface HeldSignalFixture {
    readonly service: WebRtcConnectionService;
    readonly sent: readonly QRtcSignalingMessage[];
    /** The peers the creation policy admits; every other peer is refused for its entry in `refusalReasons`. */
    readonly admittedPeerIds: Set<string>;
    readonly deniedPeerIds: Set<string>;
    readonly refusalReasons: Map<string, string>;
    /** The peers whose offers no room lets this page answer, also once it has a connection to them. */
    readonly unanswerablePeerIds: Set<string>;
    /** What the admission answers for a new peer at a full cap. */
    readonly fullCapDecision: { current: WebRtcConnectionService.InboundPeerCreationDecision; };
    deliver(envelope: ALMessage): Promise<void>;
}

const SELF = 'a-self';
const LAYOUT_REASON = 'stage-layout-mismatch';
const OTHER_REASON = 'other-hold-reason';
const SIGNAL_TTL_MS = 60_000;

let nativeRuntime: NativeRtcRuntime;

beforeEach(() => {
    nativeRuntime = installNativeRtcRuntime();
});

afterEach(() => {
    nativeRuntime.dispose();
    vi.restoreAllMocks();
});

it('applies the held signals of each peer the change admits, once and in the order they arrived', async () => {
    const fixture = await createHeldSignalFixture();
    await fixture.deliver(toSignalEnvelope('z-peer', 'offer-from-z'));
    await fixture.deliver(toSignalEnvelope('z-peer', 'candidate-1', 'candidate-1'));
    await fixture.deliver(toSignalEnvelope('y-peer', 'offer-from-y'));
    await fixture.deliver(toSignalEnvelope('z-peer', 'candidate-2', 'candidate-2'));
    expect(nativeRuntime.createdConnections).toEqual([]);
    fixture.admittedPeerIds.add('z-peer');

    fixture.service.releaseHeldInboundSignals();
    fixture.service.releaseHeldInboundSignals();

    expect(fixture.service.knownPeerIds()).toEqual(['z-peer']);
    const native = nativeRuntime.createdConnections[0]!;
    await vi.waitFor(() => expect(native.receivedCandidates).toHaveLength(2));
    expect(native.receivedDescriptions).toEqual([{ type: 'offer', sdp: 'offer-from-z-sdp' }]);
    expect(native.receivedCandidates).toEqual([{ candidate: 'candidate-1' }, { candidate: 'candidate-2' }]);
});

it('applies a signal held for a peer before a later one of that peer that arrives once the peer is admitted', async () => {
    const fixture = await createHeldSignalFixture();
    await fixture.deliver(toSignalEnvelope('z-peer', 'offer-from-z'));
    await fixture.deliver(toSignalEnvelope('z-peer', 'candidate-1', 'candidate-1'));
    fixture.admittedPeerIds.add('z-peer');

    await fixture.deliver(toSignalEnvelope('z-peer', 'candidate-2', 'candidate-2'));

    const native = nativeRuntime.createdConnections[0]!;
    expect(native.receivedDescriptions).toEqual([{ type: 'offer', sdp: 'offer-from-z-sdp' }]);
    expect(native.receivedCandidates).toEqual([{ candidate: 'candidate-1' }, { candidate: 'candidate-2' }]);
});

it('applies a held signal within about a second when nothing announces that its peer is admitted', async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const fixture = await createHeldSignalFixture(1);
    fixture.admittedPeerIds.add('x-peer').add('z-peer');
    fixture.service.ensurePeerConnectionStarted('x-peer');
    fixture.fullCapDecision.current = { decision: 'retry', reason: OTHER_REASON };
    await fixture.deliver(toSignalEnvelope('z-peer', 'offer-from-z'));
    expect(fixture.service.knownPeerIds()).toEqual(['x-peer']);

    fixture.service.removePeerIfPresent('x-peer');
    await vi.advanceTimersByTimeAsync(HELD_INBOUND_RTC_SIGNAL_RECHECK_MS);

    expect(fixture.service.knownPeerIds()).toEqual(['z-peer']);
    expect(nativeRuntime.createdConnections[1]!.receivedDescriptions).toEqual([{ type: 'offer', sdp: 'offer-from-z-sdp' }]);
});

it('keeps a hold while the peer cap is full and applies it once a slot frees', async () => {
    const fixture = await createHeldSignalFixture(1);
    await fixture.deliver(toSignalEnvelope('z-peer', 'offer-from-z'));
    fixture.admittedPeerIds.add('x-peer').add('z-peer');
    expect(fixture.service.ensurePeerConnectionStarted('x-peer').right?.peer.peerId).toBe('x-peer');

    fixture.service.releaseHeldInboundSignals();
    expect(fixture.service.knownPeerIds()).toEqual(['x-peer']);

    fixture.service.removePeerIfPresent('x-peer');
    fixture.service.releaseHeldInboundSignals();
    expect(fixture.service.knownPeerIds()).toEqual(['z-peer']);
});

it('forgets the held signals when the connect goes away', async () => {
    const fixture = await createHeldSignalFixture();
    await fixture.deliver(toSignalEnvelope('z-peer', 'offer-from-z'));
    fixture.admittedPeerIds.add('z-peer');

    fixture.service.dropHeldInboundSignals();
    fixture.service.releaseHeldInboundSignals();

    expect(nativeRuntime.createdConnections).toEqual([]);
});

it('drops and reports a signal past what it holds for one peer', async () => {
    const events: RtcSignalingDiagnostics.Event[] = [];
    const fixture = await createHeldSignalFixture(undefined, (event) => events.push(event));
    for (let index = 0; index < MAX_HELD_RTC_ICE_CANDIDATES; index += 1) {
        await fixture.deliver(toSignalEnvelope('z-peer', `candidate-${index}`, `candidate-${index}`));
    }
    expect(events).not.toContainEqual(expect.objectContaining({ disposition: 'held-limit' }));

    await fixture.deliver(toSignalEnvelope('z-peer', 'over', 'over'));

    expect(events).toContainEqual(
        expect.objectContaining({ kind: 'service-signal-route', disposition: 'held-limit', peerSessionId: 'z-peer' })
    );
});

it.each([LAYOUT_REASON, OTHER_REASON])(
    'keeps no signal refused for now on the side that sends the offers, so its next connection makes its own offer (%s)',
    async (reason) => {
        const fixture = await createHeldSignalFixture();
        fixture.refusalReasons.set('0-peer', reason);

        await fixture.deliver(toSignalEnvelope('0-peer', 'outdated-offer'));
        await fixture.deliver(toSignalEnvelope('0-peer', 'outdated-candidate', 'candidate-1'));
        fixture.admittedPeerIds.add('0-peer');
        fixture.service.releaseHeldInboundSignals();
        expect(nativeRuntime.createdConnections).toEqual([]);

        fixture.service.ensurePeerConnectionStarted('0-peer');
        await nativeRuntime.createdConnections[0]!.onnegotiationneeded?.(new Event('negotiationneeded'));
        expect(fixture.sent.map((signal) => signal.signalType)).toEqual(['Offer']);
    }
);

it.each([
    { side: 'answers', peerId: 'z-peer', applied: [{ type: 'offer', sdp: 'offer-1-sdp' }] },
    { side: 'sends the offers', peerId: '0-peer', applied: [] }
])(
    'holds an offer of a peer it already has, which no room lets it answer, only on the side that answers ($side)',
    async ({ peerId, applied }) => {
        const fixture = await createHeldSignalFixture();
        fixture.admittedPeerIds.add(peerId);
        expect(fixture.service.ensurePeerConnectionStarted(peerId).right?.peer.peerId).toBe(peerId);
        fixture.unanswerablePeerIds.add(peerId);
        await fixture.deliver(toSignalEnvelope(peerId, 'offer-1'));
        expect(nativeRuntime.createdConnections[0]!.receivedDescriptions).toEqual([]);

        fixture.unanswerablePeerIds.delete(peerId);
        fixture.service.releaseHeldInboundSignals();

        await runTurns();
        expect(nativeRuntime.createdConnections[0]!.receivedDescriptions).toEqual(applied);
    }
);

// Baselines for live delivery slice 2: what a candidate that overtakes its offer meets at the recipient today.
it.each([
    { order: 'after', peerId: 'z-peer' },
    { order: 'before', peerId: '0-peer' }
])(
    'baseline: a candidate ahead of its offer, from an admitted peer that sorts $order this one and has no connection here, creates the connection, waits in it and is applied to the offer, which is answered',
    async (
        { peerId }
    ) => {
        const fixture = await createHeldSignalFixture();
        fixture.admittedPeerIds.add(peerId);

        await fixture.deliver(toSignalEnvelope(peerId, 'candidate-1', 'candidate-1'));

        const native = nativeRuntime.createdConnections.at(-1)!;
        const applied: (string | undefined)[] = [];
        const addIceCandidate = native.addIceCandidate.bind(native);
        vi.spyOn(native, 'addIceCandidate').mockImplementation(async (candidate) => {
            applied.push(candidate?.candidate);
            await addIceCandidate(candidate ?? undefined);
        });
        expect(nativeRuntime.createdConnections).toHaveLength(1);
        expect(fixture.service.readPeer(peerId)?.connection.readDiagnostics().pendingIceCandidateQueueLength).toBe(1);
        expect(fixture.sent).toEqual([]);

        await fixture.deliver(toSignalEnvelope(peerId, 'offer-1'));

        expect(applied).toEqual(['candidate-1']);
        expect(fixture.service.readPeer(peerId)?.connection.status.pc).toBe(native);
        expect(native.remoteDescription?.sdp).toBe('offer-1-sdp');
        expect(fixture.sent.map((signal) => signal.signalType)).toEqual(['Answer']);
    }
);

it('baseline: a candidate from a peer the creation policy denies is answered nothing, creates nothing and is not kept', async () => {
    const fixture = await createHeldSignalFixture();
    fixture.deniedPeerIds.add('z-peer');
    const candidate = toSignalEnvelope('z-peer', 'candidate-1', 'candidate-1');

    await fixture.deliver(candidate);

    expect(nativeRuntime.createdConnections).toEqual([]);
    fixture.deniedPeerIds.delete('z-peer');
    fixture.admittedPeerIds.add('z-peer');
    fixture.service.releaseHeldInboundSignals();
    expect(nativeRuntime.createdConnections).toEqual([]);
    // The offer that follows creates the connection with no candidate waiting for it.
    await fixture.deliver(toSignalEnvelope('z-peer', 'offer-1'));
    expect(fixture.service.readPeer('z-peer')?.connection.readDiagnostics()).toMatchObject({
        inboundIceCandidateCount: 0,
        pendingIceCandidateQueueLength: 0
    });
});

/** Lets everything a call queued without a timer run. */
async function runTurns(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
}

async function createHeldSignalFixture(
    maxPeerConnections?: number,
    record: RtcSignalingDiagnostics['record'] = () => {}
): Promise<HeldSignalFixture> {
    let connected: QRtcSignalingTransportInput | undefined;
    const signaler: QRtcSignalingTransport = {
        connect: async (input) => {
            connected = input;
        },
        send: async (signal) => {
            sent.push(signal);
        }
    };
    const sent: QRtcSignalingMessage[] = [];
    const admittedPeerIds = new Set<string>();
    const deniedPeerIds = new Set<string>();
    const refusalReasons = new Map<string, string>();
    const unanswerablePeerIds = new Set<string>();
    const fullCapDecision: HeldSignalFixture['fullCapDecision'] = { current: 'deny' };
    const service = new WebRtcConnectionService(signaler, {
        sessionId: SELF,
        token: 'test-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 600_000 },
        dataChannelName: 'room',
        rtcSignalingTopicId: 'rtc',
        maxPeerConnections
    }, {
        faultPort: createPassThroughTransportFaultPort(),
        createOfferId: new DeterministicRtcOfferIds().createOfferId,
        nowEpochMs: () => Date.now(),
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: () => Date.now(),
        firstConnectionGeneration: Date.now(),
        signalingDiagnostics: { nowEpochMs: () => Date.now(), record },
        peerAdmission: {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideInbound: ({ peerId }) => {
                if (admittedPeerIds.has(peerId)) {
                    return 'allow';
                }
                return deniedPeerIds.has(peerId)
                    ? 'deny'
                    : { decision: 'retry', reason: refusalReasons.get(peerId) ?? LAYOUT_REASON };
            },
            decideInboundAtCap: () => fullCapDecision.current,
            decideOfferToKnownPeer: ({ peerId }) => unanswerablePeerIds.has(peerId) ? { decision: 'retry', reason: LAYOUT_REASON } : 'allow',
            decideOutbound: ({ peerId }) => admittedPeerIds.has(peerId)
        }
    });
    await service.connectSignaler();
    return {
        service,
        sent,
        admittedPeerIds,
        deniedPeerIds,
        refusalReasons,
        unanswerablePeerIds,
        fullCapDecision,
        deliver: async (envelope) => await connected!.callbacks.onMessage(SELF, 'test-token', envelope)
    };
}

function toSignalEnvelope(senderId: string, msgId: string, candidate?: string): ALMessage {
    const signal: QRtcSignalingMessage = candidate !== undefined
        ? {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: senderId,
            toId: SELF,
            sessionId: senderId,
            token: 'test-token',
            signalType: 'IceCandidate',
            connectionGeneration: 1,
            payload: { description: null, candidate: { candidate } }
        }
        : {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: senderId,
            toId: SELF,
            sessionId: senderId,
            token: 'test-token',
            signalType: 'Offer',
            offerId: msgId,
            connectionGeneration: 1,
            payload: { description: { type: 'offer', sdp: `${msgId}-sdp` }, candidate: null }
        };
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute('rtc', SELF),
        toPeerId: SELF,
        typeId: 'rtc',
        resource: signal,
        options: {
            ttlMs: SIGNAL_TTL_MS
        }
    });
    return { ...message, id: { ...message.id, msgId } };
}
