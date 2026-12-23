import { createPassThroughTransportFaultPort } from '../../../packages/shared/transport-faults/transport-fault-port.ts';
import {
    QRtcDataChannel,
    type RtcDataChannelFlowControlPolicy
} from '../../../packages/shared/webrtc/qrtc-data-channel.ts';
import { QRtcPeerConnection } from '../../../packages/shared/webrtc/qrtc-peer-connection.ts';
import type { QRtcSignalingSender } from '../../../packages/shared/webrtc/qrtc-signaling-contracts.ts';

export interface AcceptedLaneBurst {
    readonly role: 'accepts' | 'creates';
    readonly overflow: Required<RtcDataChannelFlowControlPolicy>['overflow'];
    readonly count: number;
    readonly bytes: number;
}

export interface AcceptedLaneBurstResult {
    readonly role: string;
    readonly submittedAtOpen: number;
    readonly bufferedAfterDrain: number;
    readonly laterStatus: string;
    readonly peerReceivedLater: boolean;
}

const LATER_PAYLOAD = 'after-the-burst';
const PAGE_BUSY_MS = 50;
const DRAIN_MS = 1_000;

/** Sends a burst from everything that waited for one end's lane to open, then keeps the page busy, as a game frame does. */
export async function runAcceptedLaneBurst(burst: AcceptedLaneBurst): Promise<AcceptedLaneBurstResult> {
    const peers = new Map<string, QRtcPeerConnection>();
    const signaling: QRtcSignalingSender = {
        send: async (message) => {
            // Not awaited, as over a socket: an answer waits for the offer's send to end.
            void peers.get(message.toId)?.receiveSignal(message);
        }
    };
    let offerSequence = 0;
    const createPeer = (sessionId: string, peerSessionId: string, isPolite: boolean) => {
        const peer = new QRtcPeerConnection(signaling, {
            sessionId,
            token: '',
            peerSessionId,
            iceCandidates: { iceServers: [], expiresAtEpochMs: Number.MAX_SAFE_INTEGER },
            isPolite,
            connectionGeneration: 1
        }, { createOfferId: () => `offer-${++offerSequence}` });
        peers.set(sessionId, peer);
        return peer;
    };
    const creatingPeer = createPeer('creates', 'accepts', false);
    const acceptingPeer = createPeer('accepts', 'creates', true);
    const creatingLane = createLane(creatingPeer, 'accepts', burst);
    const acceptingLane = createLane(acceptingPeer, 'creates', burst);
    const [sender, receiver] = burst.role === 'accepts'
        ? [acceptingLane, creatingLane]
        : [creatingLane, acceptingLane];
    const received: string[] = [];
    receiver.onRawMessageDo('burst', {
        onMessage: async (data) => {
            if (typeof data === 'string') {
                received.push(data);
            }
        }
    });
    try {
        acceptingPeer.connect();
        acceptingLane.connect(false);
        const waiting = Array.from({ length: burst.count }, async (_value, index) => {
            await sender.waitUntilOpen(5_000);
            const status = sender.sendRaw('x'.repeat(burst.bytes), { key: `value-${index}` }).status;
            if (index === burst.count - 1) {
                keepPageBusy(PAGE_BUSY_MS);
            }
            return status;
        });
        creatingPeer.connect();
        creatingLane.connect(true);
        const statuses = await Promise.all(waiting);
        await waitMs(DRAIN_MS);
        const bufferedAfterDrain = sender.readHealth().bufferedAmount;
        const laterStatus = sender.sendRaw(LATER_PAYLOAD, { key: 'later' }).status;
        await waitMs(DRAIN_MS / 4);
        return {
            role: sender.readHealth().role,
            submittedAtOpen: statuses.filter((status) => status === 'sent').length,
            bufferedAfterDrain,
            laterStatus,
            peerReceivedLater: received.includes(LATER_PAYLOAD)
        };
    }
    finally {
        creatingLane.reset();
        acceptingLane.reset();
        creatingPeer.reset();
        acceptingPeer.reset();
    }
}

function createLane(peer: QRtcPeerConnection, peerId: string, burst: AcceptedLaneBurst): QRtcDataChannel {
    return new QRtcDataChannel(peer, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: { readServerExpiryEpochMs: () => Date.now(), readDeviceEpochMs: () => Date.now() },
        peerId,
        dataChannelName: 'burst-lane',
        dataChannelInit: { ordered: false, maxRetransmits: 0 },
        flowControl: {
            highWatermarkBytes: 32 * 1024,
            lowWatermarkBytes: 8 * 1024,
            overflow: burst.overflow,
            maxQueueItems: 16
        }
    });
}

function keepPageBusy(durationMs: number): void {
    const endsAtMs = performance.now() + durationMs;
    while (performance.now() < endsAtMs) {
        // The page's task must not end while it is busy.
    }
}

async function waitMs(durationMs: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, durationMs));
}
