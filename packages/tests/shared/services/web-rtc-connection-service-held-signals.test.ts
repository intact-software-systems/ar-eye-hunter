import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type {
    QRtcSignalingMessage,
    QRtcSignalingTransport,
    QRtcSignalingTransportInput
} from '@shared/webrtc/qrtc-signaling-contracts.ts';

import { installNativeRtcRuntime, type NativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';
import { DeterministicRtcOfferIds } from '../webrtc/deterministic-rtc-offer-ids.ts';

interface HeldSignalFixture {
    readonly service: WebRtcConnectionService;
    readonly sent: readonly QRtcSignalingMessage[];
    /** One entry per write to the transport: the envelopes it brought due. */
    readonly broughtDue: readonly (readonly ALMessage[])[];
    /** The peers the creation policy admits; every other peer is refused for its entry in `refusalReasons`. */
    readonly admittedPeerIds: Set<string>;
    readonly deniedPeerIds: Set<string>;
    readonly refusalReasons: Map<string, string>;
    /** The peers whose offers no room lets this page answer, also once it has a connection to them. */
    readonly unanswerablePeerIds: Set<string>;
    deliver(envelope: ALMessage): Promise<void | 'retry'>;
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

it('brings due the held signals the adopted layout now admits, once', async () => {
    const fixture = await createHeldSignalFixture();
    const offer = toSignalEnvelope('z-peer', 'offer-from-z');
    expect(await fixture.deliver(offer)).toBe('retry');
    fixture.admittedPeerIds.add('z-peer');

    await fixture.service.writeHeldInboundSignalsDueNow(LAYOUT_REASON);
    await fixture.service.writeHeldInboundSignalsDueNow(LAYOUT_REASON);

    expect(fixture.broughtDue).toEqual([[offer]]);
});

it('leaves a signal held for another reason, or still refused, to its own retry', async () => {
    const fixture = await createHeldSignalFixture();
    fixture.refusalReasons.set('y-peer', OTHER_REASON);
    await fixture.deliver(toSignalEnvelope('y-peer', 'offer-from-y'));
    const offer = toSignalEnvelope('z-peer', 'offer-from-z');
    await fixture.deliver(offer);
    fixture.admittedPeerIds.add('y-peer');

    await fixture.service.writeHeldInboundSignalsDueNow(LAYOUT_REASON);
    expect(fixture.broughtDue).toEqual([]);

    fixture.admittedPeerIds.add('z-peer');
    await fixture.service.writeHeldInboundSignalsDueNow(LAYOUT_REASON);
    expect(fixture.broughtDue).toEqual([[offer]]);
});

it('forgets a held signal once it is delivered again, whether admitted, denied or reused', async () => {
    const fixture = await createHeldSignalFixture();
    const admitted = toSignalEnvelope('z-peer', 'offer-from-z');
    const denied = toSignalEnvelope('y-peer', 'offer-from-y');
    const reused = toSignalEnvelope('x-peer', 'offer-from-x');
    for (const envelope of [admitted, denied, reused]) {
        expect(await fixture.deliver(envelope)).toBe('retry');
    }

    fixture.admittedPeerIds.add('z-peer');
    expect(await fixture.deliver(admitted)).toBeUndefined();
    fixture.deniedPeerIds.add('y-peer');
    expect(await fixture.deliver(denied)).toBeUndefined();
    fixture.admittedPeerIds.add('x-peer');
    expect(fixture.service.ensurePeerConnectionStarted('x-peer').right?.peer.peerId).toBe('x-peer');
    fixture.admittedPeerIds.delete('x-peer');
    expect(await fixture.deliver(reused)).toBeUndefined();
    fixture.admittedPeerIds.add('y-peer');
    fixture.deniedPeerIds.delete('y-peer');

    await fixture.service.writeHeldInboundSignalsDueNow(LAYOUT_REASON);

    expect(fixture.broughtDue).toEqual([]);
});

it('keeps a hold while the peer cap is full and brings it due once a slot frees', async () => {
    const fixture = await createHeldSignalFixture(1);
    const offer = toSignalEnvelope('z-peer', 'offer-from-z');
    await fixture.deliver(offer);
    fixture.admittedPeerIds.add('x-peer').add('z-peer');
    expect(fixture.service.ensurePeerConnectionStarted('x-peer').right?.peer.peerId).toBe('x-peer');

    await fixture.service.writeHeldInboundSignalsDueNow(LAYOUT_REASON);
    expect(fixture.broughtDue).toEqual([]);

    fixture.service.removePeerIfPresent('x-peer');
    await fixture.service.writeHeldInboundSignalsDueNow(LAYOUT_REASON);
    expect(fixture.broughtDue).toEqual([[offer]]);
});

it.each([LAYOUT_REASON, OTHER_REASON])(
    'keeps no signal refused for now on the side that sends the offers, so its next connection makes its own offer (%s)',
    async (reason) => {
        const fixture = await createHeldSignalFixture();
        fixture.refusalReasons.set('0-peer', reason);

        expect(await fixture.deliver(toSignalEnvelope('0-peer', 'outdated-offer'))).toBeUndefined();
        expect(await fixture.deliver(toSignalEnvelope('0-peer', 'outdated-candidate', 'candidate-1'))).toBeUndefined();
        fixture.admittedPeerIds.add('0-peer');
        await fixture.service.writeHeldInboundSignalsDueNow(reason);
        expect(fixture.broughtDue).toEqual([]);

        fixture.service.ensurePeerConnectionStarted('0-peer');
        await nativeRuntime.createdConnections[0]!.onnegotiationneeded?.(new Event('negotiationneeded'));
        expect(fixture.sent.map((signal) => signal.signalType)).toEqual(['Offer']);
    }
);

it.each([
    { side: 'answers', peerId: 'z-peer', outcome: 'retry' },
    { side: 'sends the offers', peerId: '0-peer', outcome: undefined }
])(
    'holds an offer of a peer it already has, which no room lets it answer, only on the side that answers ($side)',
    async ({ peerId, outcome }) => {
        const fixture = await createHeldSignalFixture();
        fixture.admittedPeerIds.add(peerId);
        expect(fixture.service.ensurePeerConnectionStarted(peerId).right?.peer.peerId).toBe(peerId);
        fixture.unanswerablePeerIds.add(peerId);

        expect(await fixture.deliver(toSignalEnvelope(peerId, 'offer-1'))).toBe(outcome);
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

        expect(await fixture.deliver(toSignalEnvelope(peerId, 'candidate-1', 'candidate-1'))).toBeUndefined();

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

        expect(await fixture.deliver(toSignalEnvelope(peerId, 'offer-1'))).toBeUndefined();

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

    expect(await fixture.deliver(candidate)).toBeUndefined();

    expect(nativeRuntime.createdConnections).toEqual([]);
    fixture.deniedPeerIds.delete('z-peer');
    fixture.admittedPeerIds.add('z-peer');
    await fixture.service.writeHeldInboundSignalsDueNow(LAYOUT_REASON);
    expect(fixture.broughtDue).toEqual([]);
    // The offer that follows creates the connection with no candidate waiting for it.
    expect(await fixture.deliver(toSignalEnvelope('z-peer', 'offer-1'))).toBeUndefined();
    expect(fixture.service.readPeer('z-peer')?.connection.readDiagnostics()).toMatchObject({
        inboundIceCandidateCount: 0,
        pendingIceCandidateQueueLength: 0
    });
});

async function createHeldSignalFixture(maxPeerConnections?: number): Promise<HeldSignalFixture> {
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
    const broughtDue: (readonly ALMessage[])[] = [];
    const admittedPeerIds = new Set<string>();
    const deniedPeerIds = new Set<string>();
    const refusalReasons = new Map<string, string>();
    const unanswerablePeerIds = new Set<string>();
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
        writeRetainedSignalsDueNow: async (envelopes) => {
            broughtDue.push(envelopes);
            return envelopes;
        },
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
            decideOfferToKnownPeer: ({ peerId }) => unanswerablePeerIds.has(peerId) ? { decision: 'retry', reason: LAYOUT_REASON } : 'allow',
            decideOutbound: ({ peerId }) => admittedPeerIds.has(peerId)
        }
    });
    await service.connectSignaler();
    return {
        service,
        sent,
        broughtDue,
        admittedPeerIds,
        deniedPeerIds,
        refusalReasons,
        unanswerablePeerIds,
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
