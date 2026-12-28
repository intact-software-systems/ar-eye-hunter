import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

import { ServerAnswerWatch } from './server-answer-watch.ts';

/** How long live values stay on the server path after a peer link stood still; then the links are looked at again. */
export const LIVE_SERVER_PATH_MS = 60_000;

/** A link stands still when something handed to it has been unsent for as long as a live value lives. */
const STANDING_LINK_WAIT_MS = 1_000;

export namespace BrowserLiveServerPath {
    export type Connections = Pick<WebRtcConnectionService, 'readyPeerIdsForLane' | 'readPeerChannel'>;

    export interface Look {
        readonly connections: Connections;
        readonly socket: ServerAnswerWatch.Socket | undefined;
        readonly readNowMs: () => number;
    }
}

interface StandingLink {
    readonly peerId: string;
    readonly untilMs: number;
}

/**
 * Decides when a page's live values go over the server instead of its peer links. An upload that is too narrow for one
 * copy to each neighbour may still carry the one copy the server passes on. The links share that upload, so one that
 * stands still is enough. A player who vanished looks the same at first: the page drops that link after some seconds,
 * which ends the server path too. While the server does not answer, the links are no worse.
 */
export class BrowserLiveServerPath {
    readonly #serverAnswers = new ServerAnswerWatch();
    #standing: StandingLink | undefined;

    /** Asked for each live value, the only time the links are looked at. */
    decide({ connections, socket, readNowMs }: BrowserLiveServerPath.Look): boolean {
        const nowMs = readNowMs();
        const readyPeerIds = connections.readyPeerIdsForLane();
        const isOver = this.#standing === undefined || nowMs >= this.#standing.untilMs ||
            !readyPeerIds.includes(this.#standing.peerId);
        if (isOver) {
            const peerId = readyPeerIds.find((ready) => isStandingStill(connections, ready));
            this.#standing = peerId === undefined ? undefined : { peerId, untilMs: nowMs + LIVE_SERVER_PATH_MS };
        }
        return this.#standing !== undefined && this.#serverAnswers.isAnswering(socket, readNowMs);
    }
}

function isStandingStill(connections: BrowserLiveServerPath.Connections, peerId: string): boolean {
    return (connections.readPeerChannel(peerId)?.readUnsentWaitMs() ?? 0) >= STANDING_LINK_WAIT_MS;
}
