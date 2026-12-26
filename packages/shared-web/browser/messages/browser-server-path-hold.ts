import { isRtcChannelFull } from '@shared/multicast/compute-rtc-backpressure.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

/** How long sends with a fallback stay on the server path after a peer link was found full (D1378). */
export const SERVER_PATH_HOLD_MS = 60_000;

export namespace BrowserServerPathHold {
    export type Connections = Pick<WebRtcConnectionService, 'readyPeerIdsForLane' | 'readPeerChannel'>;
}

/**
 * Decides when a page's sends that have a fallback go over the server instead of its peer links. An uplink that is too
 * narrow for one copy to each neighbour may still carry the one copy the server passes on. One full link starts the
 * hold, whichever link it is, since they share the uplink; the first send after it looks at the links again.
 */
export class BrowserServerPathHold {
    readonly #nowMonotonicMs: () => number;
    #heldUntilMs = 0;

    constructor(nowMonotonicMs: () => number) {
        this.#nowMonotonicMs = nowMonotonicMs;
    }

    decideHeld(connections: BrowserServerPathHold.Connections): boolean {
        const nowMs = this.#nowMonotonicMs();
        if (nowMs >= this.#heldUntilMs && hasFullLink(connections)) {
            this.#heldUntilMs = nowMs + SERVER_PATH_HOLD_MS;
        }
        return nowMs < this.#heldUntilMs;
    }
}

function hasFullLink(connections: BrowserServerPathHold.Connections): boolean {
    return connections.readyPeerIdsForLane().some((peerId) => {
        const channel = connections.readPeerChannel(peerId);
        return channel !== undefined && isRtcChannelFull(channel.readHealth());
    });
}
