import type { ALChannelPurpose } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

import { ServerAnswerWatch } from './server-answer-watch.ts';

/** How long messages stay on the server path after a peer link stood still; then the links are looked at again. */
export const SERVER_PATH_MS = 60_000;

/** A link stands still when something handed to it has been unsent for as long as a live value lives. */
const STANDING_LINK_WAIT_MS = 1_000;

/** The server takes about 20 messages a second from one session; the rest is for what goes over it anyway. */
const MOVED_A_SECOND = 15;

/** Live values alone never fill the path, so a notification finds room. */
const LIVE_MOVED_A_SECOND = 10;

export namespace BrowserServerPath {
    /** What may move. A command stays: sent to a server that does not answer, it has no way back to the links. */
    export type Purpose = Exclude<ALChannelPurpose, 'command'>;

    export type Connections = Pick<WebRtcConnectionService, 'readyPeerIdsForLane' | 'readPeerChannel'>;

    export interface Look {
        readonly connections: Connections;
        readonly socket: ServerAnswerWatch.Socket | undefined;
        readonly readNowMs: () => number;
    }
}

interface StandingLink {
    readonly peerId: string;
    /** A new link to the same player is another channel. */
    readonly channel: ReturnType<BrowserServerPath.Connections['readPeerChannel']>;
    readonly untilMs: number;
}

interface MovedMessage {
    readonly purpose: BrowserServerPath.Purpose;
    readonly atMs: number;
}

/**
 * Decides when a page's live values and notifications go over the server instead of its peer links. An upload that is
 * too narrow for one copy to each neighbour may still carry the one copy the server passes on. The links share that
 * upload, so one that stands still is enough, and what may move goes together: what stayed would fill the links again.
 * A player who vanished looks the same at first: the page drops that link after some seconds, which ends the server
 * path too. While the server does not answer, the links are no worse.
 */
export class BrowserServerPath {
    readonly #serverAnswers = new ServerAnswerWatch();
    #standing: StandingLink | undefined;
    #moved: readonly MovedMessage[] = [];

    /** Asked for each send that may move, the only time the links are looked at for this. */
    isOpen({ connections, socket, readNowMs }: BrowserServerPath.Look): boolean {
        const nowMs = readNowMs();
        const readyPeerIds = connections.readyPeerIdsForLane();
        const isOver = this.#standing === undefined || nowMs >= this.#standing.untilMs ||
            !readyPeerIds.includes(this.#standing.peerId) ||
            connections.readPeerChannel(this.#standing.peerId) !== this.#standing.channel;
        if (isOver) {
            this.#standing = readyPeerIds
                .map((peerId) => ({
                    peerId,
                    channel: connections.readPeerChannel(peerId),
                    untilMs: nowMs + SERVER_PATH_MS
                }))
                .find(({ channel }) => (channel?.readUnsentWaitMs() ?? 0) >= STANDING_LINK_WAIT_MS);
        }
        return this.#standing !== undefined && this.#serverAnswers.isAnswering(socket, readNowMs);
    }

    /** Whether one more message fits in this second, and takes its place when it does. */
    takePlace(purpose: BrowserServerPath.Purpose, nowMs: number): boolean {
        this.#moved = this.#moved.filter(({ atMs }) => nowMs - atMs < 1_000);
        const live = this.#moved.filter((moved) => moved.purpose === 'live').length;
        if (this.#moved.length >= MOVED_A_SECOND || (purpose === 'live' && live >= LIVE_MOVED_A_SECOND)) {
            return false;
        }
        this.#moved = [...this.#moved, { purpose, atMs: nowMs }];
        return true;
    }
}
