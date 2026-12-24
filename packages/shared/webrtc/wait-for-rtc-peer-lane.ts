import type { PeerId } from '../api/api-config.ts';
import { CommandCancelledError, CommandTimedOutError } from '../cache/Command.ts';
import type { WebRtcConnectionService } from '../services/web-rtc-connection-service.ts';
import type { QRtcDataChannel } from './qrtc-data-channel.ts';
import {
    isClosedRtcChannelHealth,
    isOpenRtcChannelHealth,
    waitForRtcChannelOpenOrAbort
} from './rtc-data-channel-open-state.ts';

interface PeerLaneIdentity {
    readonly peerId: PeerId;
    readonly laneId: string;
}

export interface PeerLaneWaitInput extends PeerLaneIdentity {
    readonly connected: WebRtcConnectionService.PeerConnectionResult;
    readonly timeoutMs: number;
    /** Ends the wait; it aborts when the caller cancels and when the wait's budget is used up. */
    readonly signal: AbortSignal | undefined;
    /** The peer's connection now, dialled again if `ended` has gone; undefined when `ended` was disconnected on purpose. */
    continueAfter(ended: WebRtcConnectionService.Peer): WebRtcConnectionService.PeerConnectionResult | undefined;
}

export interface OpenPeerLane {
    readonly peer: WebRtcConnectionService.Peer;
    readonly channel: QRtcDataChannel;
}

class WebRtcPeerLaneOpenFailure extends Error {
    readonly status: Exclude<WebRtcConnectionService.PeerLaneOpenStatus, 'open'>;
    readonly lane: PeerLaneIdentity;

    constructor(
        status: Exclude<WebRtcConnectionService.PeerLaneOpenStatus, 'open'>,
        lane: PeerLaneIdentity,
        options?: ErrorOptions
    ) {
        super(`RTC lane ${lane.laneId} for peer ${lane.peerId}: ${status}`, options);
        this.status = status;
        this.lane = lane;
        this.name = 'WebRtcPeerLaneOpenFailure';
    }
}

/**
 * Waits for the lane on the peer's connection, and on the one that replaces it while the budget lasts: a connection that
 * fails is dialled again, so its end says nothing about the peer (D1306).
 */
export async function waitForRtcPeerLane(input: PeerLaneWaitInput): Promise<OpenPeerLane> {
    let connected = input.connected;
    while (true) {
        const lane = readStartedPeerLane(connected, input);
        if (
            isOpenRtcChannelHealth(lane.channel.readHealth()) ||
            await waitForRtcChannelOpenOrAbort(lane.channel, input.timeoutMs, input.signal)
        ) {
            return lane;
        }
        if (input.timeoutMs <= 0) {
            throw new WebRtcPeerLaneOpenFailure('timeout', input);
        }
        const continued = input.continueAfter(lane.peer);
        if (continued === undefined) {
            throw new WebRtcPeerLaneOpenFailure('closed', input);
        }
        connected = continued;
    }
}

function readStartedPeerLane(
    connected: WebRtcConnectionService.PeerConnectionResult,
    identity: PeerLaneIdentity
): OpenPeerLane {
    if (connected.left) {
        throw toPeerLaneOpenFailureFromConnectLeft(connected.left, identity.laneId);
    }
    const peer = connected.right?.peer;
    if (!peer) {
        throw new WebRtcPeerLaneOpenFailure('no-peer', identity);
    }
    const channel = peer.channels.get(identity.laneId);
    if (!channel) {
        throw new WebRtcPeerLaneOpenFailure('no-lane', identity);
    }
    if (isClosedRtcChannelHealth(channel.readHealth())) {
        throw new WebRtcPeerLaneOpenFailure('closed', identity);
    }
    return { peer, channel };
}

function toPeerLaneOpenFailureFromConnectLeft(
    left: WebRtcConnectionService.PeerConnectionLeft,
    laneId: string
): WebRtcPeerLaneOpenFailure {
    const lane = { peerId: left.peerId, laneId };
    if (left.kind === 'self') {
        return new WebRtcPeerLaneOpenFailure('self', lane);
    }
    if (left.kind === 'connect-exhausted') {
        return new WebRtcPeerLaneOpenFailure('exhausted', lane, { cause: left.error });
    }
    if (left.kind === 'dial-denied') {
        return new WebRtcPeerLaneOpenFailure('connect-failed', lane);
    }
    return new WebRtcPeerLaneOpenFailure('connect-failed', lane, { cause: left.error });
}

export function toPeerLaneOpenResultFromError(
    error: Error,
    lane: PeerLaneIdentity,
    peer: WebRtcConnectionService.Peer | undefined
): WebRtcConnectionService.PeerLaneOpenResult {
    const status = error instanceof WebRtcPeerLaneOpenFailure
        ? error.status
        : error instanceof CommandTimedOutError
        ? 'timeout'
        : error instanceof CommandCancelledError
        ? 'aborted'
        : 'failed';
    return { status, ...lane, peer, error };
}
