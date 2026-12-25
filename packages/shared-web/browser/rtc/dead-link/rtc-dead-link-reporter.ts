import type { PeerId } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import {
    computeLinksAfterOpening,
    computeLinksAfterRemoval,
    computeReportDueAtMs,
    computeWatchedLinks,
    toLinkKey,
    type WatchedLink
} from './compute-dead-link-watch.ts';
import { getLayoutLinks, type LayoutLinkSources } from './get-layout-links.ts';

export namespace RtcDeadLinkReporter {
    export interface Report {
        readonly groupRef: GroupRef;
        readonly reportedSessionId: PeerId;
        readonly reportId: string;
    }

    export interface Input extends LayoutLinkSources {
        readonly connections: Pick<
            WebRtcConnectionService,
            'onRtcPeerLifecycleDo' | 'readPeer' | 'removeRtcPeerLifecycleById'
        >;
        readonly socket: Pick<JsonWebSocketClient, 'onWebsocketCallbacksDo' | 'removeWebsocketCallbackById'>;
        /** Resolves when the server has answered on the open connection, or that connection has closed. */
        readonly awaitServerAnswer: () => Promise<void>;
        readonly sendReport: (report: Report) => 'sent' | 'not-sent';
        readonly newReportId: () => string;
        /** Times a link. A change of the device's clock must not move it. */
        readonly nowMonotonicMs: () => number;
        readonly timers: Pick<Timers, 'schedule'>;
    }
}

const CALLBACK_ID = 'rtc-dead-link-reporter';
const SEND_RETRY_MS = 1_000;
/** A later answer comes from a network that was away, not from a slow server. */
const SERVER_ANSWER_LIMIT_MS = 2_000;

/**
 * Reports the neighbours of this page's layouts whose lane is dead. It compares the layout with the lanes that are
 * open now, at every change and when a time is due, so no way in which a connection can go away escapes it.
 *
 * It watches only while the page is connected to the server. While it is not, its neighbours close their lanes to it
 * for a good reason, so on its return every link that is not open counts as just named. The connection can look open
 * while the page's own network is gone, so the server must answer before a report is sent.
 */
export class RtcDeadLinkReporter {
    readonly #input: RtcDeadLinkReporter.Input;
    #watching = false;
    #watchedLinks: ReadonlyMap<string, WatchedLink> = new Map();
    /** When the last report of each link was sent. */
    readonly #reportSentAtMs = new Map<string, number>();
    #cancelWake: (() => void) | undefined;

    constructor(input: RtcDeadLinkReporter.Input) {
        this.#input = input;
    }

    start(): void {
        const { connections, socket } = this.#input;
        socket.onWebsocketCallbacksDo(CALLBACK_ID, {
            onOpen: () => this.#startWatching(),
            onClose: () => this.#stopWatching()
        });
        connections.onRtcPeerLifecycleDo(CALLBACK_ID, {
            onCreated: (peer) => this.#observeLane(peer),
            onDeleted: (peer) => {
                this.#watchedLinks = computeLinksAfterRemoval(
                    this.#watchedLinks,
                    peer.peerId,
                    this.#input.nowMonotonicMs()
                );
            }
        });
        this.#startWatching();
    }

    stop(): void {
        const { connections, socket } = this.#input;
        this.#stopWatching();
        socket.removeWebsocketCallbackById(CALLBACK_ID);
        connections.removeRtcPeerLifecycleById(CALLBACK_ID);
    }

    /** Compares the layouts with the open lanes, and reports the links that are due. */
    observeLinks(): void {
        if (!this.#watching) {
            return;
        }
        const nowMs = this.#input.nowMonotonicMs();
        this.#watchedLinks = computeWatchedLinks(this.#watchedLinks, getLayoutLinks(this.#input), nowMs);
        if (this.#dueLinks(nowMs).length > 0) {
            void this.#reportDueLinks();
        }
        this.#scheduleWake(nowMs);
    }

    #startWatching(): void {
        this.#watching = true;
        this.#watchedLinks = new Map();
        this.observeLinks();
    }

    #stopWatching(): void {
        this.#watching = false;
        this.#cancelWake?.();
        this.#cancelWake = undefined;
    }

    async #reportDueLinks(): Promise<void> {
        const askedAtMs = this.#input.nowMonotonicMs();
        await this.#input.awaitServerAnswer();
        if (!this.#watching) {
            return;
        }
        const nowMs = this.#input.nowMonotonicMs();
        if (nowMs > askedAtMs + SERVER_ANSWER_LIMIT_MS) {
            this.#startWatching();
            return;
        }
        for (const link of this.#dueLinks(nowMs)) {
            this.#sendReport(link, nowMs);
        }
        this.#scheduleWake(nowMs);
    }

    #dueLinks(nowMs: number): readonly WatchedLink[] {
        return [...this.#watchedLinks.values()].filter((link) => {
            const dueAtMs = this.#readDueAtMs(link);
            return dueAtMs !== null && dueAtMs <= nowMs;
        });
    }

    #readDueAtMs(link: WatchedLink): number | null {
        return computeReportDueAtMs(link, this.#reportSentAtMs.get(toLinkKey(link)));
    }

    #observeLane(peer: WebRtcConnectionService.Peer): void {
        peer.channel.onRtcCallbacksDo(CALLBACK_ID, {
            onOpen: async () => {
                this.#watchedLinks = computeLinksAfterOpening(this.#watchedLinks, peer.peerId);
                this.observeLinks();
            },
            onClose: async () => this.observeLinks()
        });
    }

    #sendReport(link: WatchedLink, nowMs: number): void {
        const reportId = this.#input.newReportId();
        if (this.#input.sendReport({ groupRef: link.groupRef, reportedSessionId: link.peerId, reportId }) === 'sent') {
            this.#reportSentAtMs.set(toLinkKey(link), nowMs);
        }
    }

    #scheduleWake(nowMs: number): void {
        this.#cancelWake?.();
        this.#cancelWake = undefined;
        const dueAtMs = [...this.#watchedLinks.values()]
            .map((link) => this.#readDueAtMs(link))
            .filter((atMs) => atMs !== null);
        if (dueAtMs.length === 0) {
            return;
        }
        const delayMs = Math.min(...dueAtMs) - nowMs;
        // A report that is still due could not be sent now.
        this.#cancelWake = this.#input.timers.schedule(
            () => this.observeLinks(),
            delayMs > 0 ? delayMs : SEND_RETRY_MS
        );
    }
}
