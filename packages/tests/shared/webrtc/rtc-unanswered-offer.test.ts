import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';

import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    SimulatedNativeRtcPeerConnection,
    type NativeRtcConnectionFixture,
    type NativeRtcRuntime
} from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';

/** The lesser session id is the polite side of a pair. */
const POLITE = 'a';
const IMPOLITE = 'z';
const ESTABLISHMENT_TIMEOUT_MS = 30_000;

interface Page {
    readonly fixture: NativeRtcConnectionFixture;
    readonly peerId: string;
    deliveredCount: number;
}

interface RtcPair {
    readonly runtime: NativeRtcRuntime;
    readonly polite: Page;
    readonly impolite: Page;
}

beforeEach(() => {
    vi.useFakeTimers({ now: 1_000 });
    onTestFinished(() => {
        vi.useRealTimers();
    });
});

function openPage(runtime: NativeRtcRuntime, sessionId: string, peerId: string): Page {
    const fixture = createNativeRtcConnectionFixture(
        {
            sessionId,
            token: 'token',
            dataChannelName: 'room',
            rtcSignalingTopicId: 'rtc',
            iceCandidates: { iceServers: [], expiresAtEpochMs: 1_000_000 },
            peerEstablishmentTimeout: { enabled: true, timeoutMs: ESTABLISHMENT_TIMEOUT_MS }
        },
        runtime,
        { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
    );
    onTestFinished(() => {
        fixture.dispose();
    });
    return { fixture, peerId, deliveredCount: 0 };
}

async function createPair(): Promise<RtcPair> {
    const runtime = installNativeRtcRuntime();
    onTestFinished(() => {
        runtime.dispose();
    });
    const pair = {
        runtime,
        polite: openPage(runtime, POLITE, IMPOLITE),
        impolite: openPage(runtime, IMPOLITE, POLITE)
    };
    await pair.polite.fixture.service.connectSignaler();
    await pair.impolite.fixture.service.connectSignaler();
    return pair;
}

/** Hands every signal sent since the last call to the other page, except those `isLost` names. */
async function deliverSignals(
    pair: RtcPair,
    isLost: (signal: QRtcSignalingMessage) => boolean = () => false
): Promise<void> {
    let isSettled = false;
    while (!isSettled) {
        isSettled = true;
        for (const [sender, receiver] of [[pair.polite, pair.impolite], [pair.impolite, pair.polite]]) {
            while (sender.deliveredCount < sender.fixture.sentSignals.length) {
                const signal = sender.fixture.sentSignals[sender.deliveredCount];
                sender.deliveredCount++;
                isSettled = false;
                if (!isLost(signal)) {
                    await receiver.fixture.receive(signal);
                }
            }
        }
    }
}

async function offerFrom({ fixture, peerId }: Page): Promise<void> {
    fixture.service.ensurePeerConnectionStarted(peerId, true);
    const native = fixture.nativePeer(peerId);
    await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
}

function nativeOf({ fixture, peerId }: Page): SimulatedNativeRtcPeerConnection {
    return fixture.nativePeer(peerId);
}

async function openPair(pair: RtcPair): Promise<void> {
    await offerFrom(pair.impolite);
    await deliverSignals(pair);
    nativeOf(pair.impolite).setConnected();
    nativeOf(pair.polite).setConnected();
}

function descriptionsSent({ fixture }: Page): readonly QRtcSignalingMessage[] {
    return fixture.sentSignals.filter(({ signalType }) => signalType !== 'IceCandidate');
}

function offerIdsSent({ fixture }: Page): readonly string[] {
    return fixture.sentSignals.flatMap((signal) => signal.signalType === 'Offer' ? [signal.offerId] : []);
}

function offerIdsAnswered({ fixture }: Page): readonly string[] {
    return fixture.sentSignals.flatMap((signal) => signal.signalType === 'Answer' ? [signal.offerId] : []);
}

/** The browser refuses the next `refusals` answers, whichever page gives them. */
function refuseAnswers(refusals: number): void {
    let refused = 0;
    const setLocalDescription = SimulatedNativeRtcPeerConnection.prototype.setLocalDescription;
    vi.spyOn(SimulatedNativeRtcPeerConnection.prototype, 'setLocalDescription').mockImplementation(
        async function (this: SimulatedNativeRtcPeerConnection, description) {
            if (this.signalingState === 'have-remote-offer' && refused < refusals) {
                refused++;
                throw new DOMException('Fingerprint provided but no identity available', 'OperationError');
            }
            await setLocalDescription.call(this, description);
        }
    );
    onTestFinished(() => {
        vi.restoreAllMocks();
    });
}

describe('an offer that gets no answer', () => {
    it.each(['Offer', 'Answer'])('completes the setup within 3 s when its first %s is lost', async (lostType) => {
        const pair = await createPair();
        await offerFrom(pair.impolite);
        await deliverSignals(pair, ({ signalType }) => signalType === lostType);
        expect(nativeOf(pair.impolite).signalingState).toBe('have-local-offer');

        await vi.advanceTimersByTimeAsync(3_000);
        await deliverSignals(pair);

        expect(nativeOf(pair.impolite).signalingState).toBe('stable');
        expect(nativeOf(pair.polite).signalingState).toBe('stable');
        expect(pair.runtime.createdConnections).toHaveLength(2);
    });

    it.each(['Offer', 'Answer'])('completes a renegotiation within 3 s when its %s is lost', async (lostType) => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.impolite);
        await deliverSignals(pair, ({ signalType }) => signalType === lostType);
        expect(nativeOf(pair.impolite).signalingState).toBe('have-local-offer');

        await vi.advanceTimersByTimeAsync(3_000);
        await deliverSignals(pair);

        expect(nativeOf(pair.impolite).signalingState).toBe('stable');
        expect(nativeOf(pair.polite).receivedDescriptions).toHaveLength(2);
        expect(nativeOf(pair.impolite).receivedDescriptions).toHaveLength(2);
    });

    it('is answered again with the first answer, and a later offer of the answering page stays open', async () => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.impolite);
        await deliverSignals(pair, ({ signalType }) => signalType === 'Answer');
        await offerFrom(pair.polite);
        await deliverSignals(pair);

        await vi.advanceTimersByTimeAsync(3_000);
        await deliverSignals(pair);

        expect(nativeOf(pair.impolite).signalingState).toBe('stable');
        expect(nativeOf(pair.polite).signalingState).toBe('have-local-offer');
        expect(nativeOf(pair.polite).receivedDescriptions).toHaveLength(2);

        await vi.advanceTimersByTimeAsync(4_000);
        await deliverSignals(pair);

        expect(nativeOf(pair.polite).signalingState).toBe('stable');
        expect(offerIdsSent(pair.polite)).toEqual(['offer-1', 'offer-1', 'offer-1']);
    });

    // The polite page answers on three more native connections; the impolite one has a channel of its own and keeps its first.
    it.each([['polite', 4], ['impolite', 1]] as const)(
        'is answered on its copy when the browser of the %s page refused all %i answers at set-up',
        async (answeringSide, refusals) => {
            const pair = await createPair();
            const answering = pair[answeringSide];
            const offering = answeringSide === 'polite' ? pair.impolite : pair.polite;
            refuseAnswers(refusals);
            vi.spyOn(console, 'error').mockImplementation(() => {});
            await offerFrom(offering);
            await deliverSignals(pair);
            expect(offerIdsAnswered(answering)).toEqual([]);

            await vi.advanceTimersByTimeAsync(3_000);
            await deliverSignals(pair);

            expect(nativeOf(offering).signalingState).toBe('stable');
            expect(nativeOf(answering).signalingState).toBe('stable');
            expect(offerIdsAnswered(answering)).toEqual(['offer-1']);
        }
    );

    it.each(['polite', 'impolite'] as const)(
        'is answered on its copy when the browser of the %s page refused the answer of a renegotiation',
        async (answeringSide) => {
            const pair = await createPair();
            const answering = pair[answeringSide];
            const offering = answeringSide === 'polite' ? pair.impolite : pair.polite;
            await openPair(pair);
            refuseAnswers(1);
            vi.spyOn(console, 'error').mockImplementation(() => {});
            await offerFrom(offering);
            await expect(deliverSignals(pair)).rejects.toThrow('no identity available');
            expect(nativeOf(answering).signalingState).toBe('have-remote-offer');

            await vi.advanceTimersByTimeAsync(3_000);
            await deliverSignals(pair);

            expect(nativeOf(offering).signalingState).toBe('stable');
            expect(nativeOf(answering).signalingState).toBe('stable');
        }
    );

    it('is sent again after 2, 4 and 8 s, then every 32 s at most, for as long as the connection lives', async () => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.impolite);
        const sentAtSeconds: number[] = [];
        for (let second = 1; second <= 130; second++) {
            const sentCount = descriptionsSent(pair.impolite).length;
            await vi.advanceTimersByTimeAsync(1_000);
            if (descriptionsSent(pair.impolite).length > sentCount) {
                sentAtSeconds.push(second);
            }
        }

        expect(sentAtSeconds).toEqual([2, 6, 14, 30, 62, 94, 126]);
        expect(new Set(offerIdsSent(pair.impolite).slice(1))).toEqual(new Set(['offer-2']));
        pair.impolite.fixture.service.disconnectPeer(POLITE);
        const sentCount = pair.impolite.fixture.sentSignals.length;
        await vi.advanceTimersByTimeAsync(130_000);
        expect(pair.impolite.fixture.sentSignals).toHaveLength(sentCount);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('is sent again with the candidates gathered since', async () => {
        const pair = await createPair();
        await offerFrom(pair.impolite);
        const gathered = { type: 'offer', sdp: 'offer-sdp with a candidate' } as const;
        nativeOf(pair.impolite).pendingLocalDescription = { ...gathered, toJSON: () => gathered };

        await vi.advanceTimersByTimeAsync(2_000);

        expect(descriptionsSent(pair.impolite).map(({ payload }) => payload.description?.sdp)).toEqual([
            'offer-sdp',
            'offer-sdp with a candidate'
        ]);
    });

    // The side that sends the offers holds none it refused (D1334), so the copy is what brings the offer back.
    it('is answered on its copy when the page that sends the offers had no room that allowed the peer', async () => {
        const pair = await createPair();
        await openPair(pair);
        const decide = vi.spyOn(UNGATED_TEST_PEER_ADMISSION, 'decideOfferToKnownPeer')
            .mockReturnValue({ decision: 'retry', reason: 'no-room-allows-the-peer' });
        await offerFrom(pair.polite);
        await deliverSignals(pair);
        expect(offerIdsAnswered(pair.impolite)).toEqual([]);

        decide.mockReturnValue('allow');
        await vi.advanceTimersByTimeAsync(2_000);
        await deliverSignals(pair);

        expect(offerIdsAnswered(pair.impolite)).toEqual(['offer-1']);
        expect(nativeOf(pair.polite).signalingState).toBe('stable');
    });

    it('is not sent again once its answer arrived', async () => {
        const pair = await createPair();
        await openPair(pair);

        await vi.advanceTimersByTimeAsync(130_000);

        expect(offerIdsSent(pair.impolite)).toEqual(['offer-1']);
    });

    it('is not sent again once the polite page took it back for the offer of the other page', async () => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.polite);
        await offerFrom(pair.impolite);
        await deliverSignals(pair);

        await vi.advanceTimersByTimeAsync(130_000);

        expect(offerIdsSent(pair.polite)).toEqual(['offer-1']);
        expect(nativeOf(pair.impolite).signalingState).toBe('stable');
    });

    it('is not sent again when its answer arrives while a copy is on its way out', async () => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.impolite);
        const held = Promise.withResolvers<void>();
        const { signaler } = pair.impolite.fixture;
        const sendAtOnce = signaler.send.bind(signaler);
        vi.spyOn(signaler, 'send').mockImplementation(async (message) => {
            await sendAtOnce(message);
            await held.promise;
        });
        await vi.advanceTimersByTimeAsync(2_000);
        await deliverSignals(pair);
        expect(nativeOf(pair.impolite).signalingState).toBe('stable');

        held.resolve();
        await vi.advanceTimersByTimeAsync(130_000);

        expect(offerIdsSent(pair.impolite)).toEqual(['offer-1', 'offer-2', 'offer-2']);
    });

    it('is not sent under the id of an earlier offer that the page took back', async () => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.polite);
        await offerFrom(pair.impolite);
        await deliverSignals(pair);

        await offerFrom(pair.polite);
        await vi.advanceTimersByTimeAsync(7_000);

        expect(offerIdsSent(pair.polite)).toEqual(['offer-1', 'offer-2', 'offer-2', 'offer-2']);
    });

    it('is sent again when the transport refused it, and the failure is reported once', async () => {
        const pair = await createPair();
        await openPair(pair);
        const failedTypes: string[] = [];
        pair.impolite.fixture.service.onRtcPeerLifecycleDo('unanswered-offer', {
            onCreated: () => {},
            onDeleted: () => {},
            onSignalingFailed: (_peer, { signalType }) => failedTypes.push(signalType)
        });
        const refuse = async () => {
            throw new Error('Signaling storage is full');
        };
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(pair.impolite.fixture.signaler, 'send').mockImplementationOnce(refuse).mockImplementationOnce(refuse);
        await offerFrom(pair.impolite);

        await vi.advanceTimersByTimeAsync(7_000);
        await deliverSignals(pair);

        expect(nativeOf(pair.impolite).signalingState).toBe('stable');
        expect(failedTypes).toEqual(['Offer']);
    });

    it('is not taken a second time when only the answer could not be sent', async () => {
        const pair = await createPair();
        await openPair(pair);
        vi.spyOn(pair.polite.fixture.signaler, 'send').mockRejectedValueOnce(new Error('Signaling storage is full'));
        await offerFrom(pair.impolite);
        await expect(deliverSignals(pair)).rejects.toThrow('Signaling storage is full');
        await offerFrom(pair.polite);

        await vi.advanceTimersByTimeAsync(2_000);
        await deliverSignals(pair, ({ signalType, fromId }) => signalType === 'Offer' && fromId === POLITE);

        expect(nativeOf(pair.impolite).signalingState).toBe('stable');
        expect(nativeOf(pair.polite).receivedDescriptions).toHaveLength(2);
        expect(nativeOf(pair.polite).signalingState).toBe('have-local-offer');
    });

    it('is sent again while the browser rejects its answer, and completes with the first one it takes', async () => {
        const pair = await createPair();
        await openPair(pair);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const applyAnswer = vi.spyOn(nativeOf(pair.impolite), 'setRemoteDescription');
        const copyWaitsMs = [2_000, 4_000, 8_000, 16_000, 32_000];
        for (const _ of copyWaitsMs) {
            applyAnswer.mockRejectedValueOnce(new DOMException('Failed to set remote answer sdp', 'OperationError'));
        }
        await offerFrom(pair.impolite);
        for (const waitMs of copyWaitsMs) {
            await expect(deliverSignals(pair)).rejects.toThrow('Failed to set remote answer sdp');
            await vi.advanceTimersByTimeAsync(waitMs);
        }
        expect(nativeOf(pair.impolite).signalingState).toBe('have-local-offer');

        await deliverSignals(pair);

        expect(nativeOf(pair.impolite).signalingState).toBe('stable');
    });

    it('changes nothing when a copy of it arrives after later offers were answered', async () => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.impolite);
        await deliverSignals(pair);
        const [firstOffer] = descriptionsSent(pair.impolite);

        await pair.polite.fixture.receive(firstOffer);
        expect(nativeOf(pair.polite).receivedDescriptions).toHaveLength(2);

        await offerFrom(pair.polite);
        await deliverSignals(pair);
        const sentCount = pair.polite.fixture.sentSignals.length;
        await pair.polite.fixture.receive(firstOffer);

        expect(nativeOf(pair.polite).signalingState).toBe('stable');
        expect(nativeOf(pair.polite).receivedDescriptions).toHaveLength(3);
        expect(pair.polite.fixture.sentSignals).toHaveLength(sentCount);
    });

    it('is not the first offer of a reopened page that sends the offers itself', async () => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.polite);
        const reopened = openPage(pair.runtime, IMPOLITE, POLITE);
        await reopened.fixture.service.connectSignaler();
        await vi.advanceTimersByTimeAsync(2_000);
        const [, copy] = pair.polite.fixture.sentSignals.filter(({ signalType }) => signalType === 'Offer');

        expect(await reopened.fixture.receive(copy)).toBeUndefined();
        expect(reopened.fixture.service.readPeer(POLITE)).toBeUndefined();

        await offerFrom(reopened);
        expect(descriptionsSent(reopened).map(({ signalType }) => signalType)).toEqual(['Offer']);
    });

    it('is answered by a reopened page that sends no offers itself', async () => {
        const pair = await createPair();
        await openPair(pair);
        await offerFrom(pair.impolite);
        const reopened = openPage(pair.runtime, POLITE, IMPOLITE);
        await reopened.fixture.service.connectSignaler();
        await vi.advanceTimersByTimeAsync(2_000);
        const [, , copy] = pair.impolite.fixture.sentSignals.filter(({ signalType }) => signalType === 'Offer');

        await reopened.fixture.receive(copy);

        expect(offerIdsAnswered(reopened)).toEqual([offerIdsSent(pair.impolite)[2]]);
    });

    it('is taken anew by a native connection that did not answer it', async () => {
        const pair = await createPair();
        await openPair(pair);
        const [offer] = descriptionsSent(pair.impolite);
        const answering = pair.polite.fixture.service.readPeer(IMPOLITE)?.connection;
        answering?.reset();
        answering?.connect();
        const fresh = nativeOf(pair.polite);

        await answering?.receiveSignal(offer);

        expect(fresh.receivedDescriptions).toHaveLength(1);
        expect(fresh.signalingState).toBe('stable');
        expect(offerIdsAnswered(pair.polite)).toEqual(['offer-1', 'offer-1']);
    });
});
