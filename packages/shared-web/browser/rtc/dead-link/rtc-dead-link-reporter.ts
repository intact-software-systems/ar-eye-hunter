import type { PeerId } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import {
    computeLinksAfterRemoval,
    computeLinksAfterReturn,
    computeReportDueAtMs,
    computeWatchedLinks,
    getDeadLinks,
    LANE_OPENING_LIMIT_MS,
    toReportKey,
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
 * It reports only while the page is connected to the server. While it is not, its neighbours may close their lanes to it
 * for a good reason, so on its return such a lane counts as just named, unless another lane shows that the room kept the
 * page. A link that was dead before the loss keeps its time. The connection can look open while the page's own network
 * is gone, so the server must answer before a report is sent; when it did not, every link starts anew.
 */
export class RtcDeadLinkReporter {
    readonly #input: RtcDeadLinkReporter.Input;
    #connected = false;
    #questionCount = 0;
    /** The links that were dead at the last loss of the server connection; undefined when every link starts anew. */
    #deadBeforeLoss: ReadonlyMap<string, WatchedLink> | undefined;
    #returnedAtMs = 0;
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
            onOpen: () => this.#resumeReports(),
            onClose: () => this.#suspendReports()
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
        this.#resumeReports();
    }

    stop(): void {
        const { connections, socket } = this.#input;
        this.#suspendReports();
        socket.removeWebsocketCallbackById(CALLBACK_ID);
        connections.removeRtcPeerLifecycleById(CALLBACK_ID);
    }

    /** Compares the layouts with the open lanes, and reports the links that are due. */
    observeLinks(): void {
        const nowMs = this.#input.nowMonotonicMs();
        this.#watchedLinks = computeWatchedLinks({
            watchedLinks: this.#watchedLinks,
            deadBeforeLoss: this.#getLinksDeadBeforeLoss(nowMs),
            layoutLinks: getLayoutLinks(this.#input),
            nowMs
        });
        if (!this.#connected) {
            return;
        }
        if (this.#dueLinks(nowMs).length > 0) {
            void this.#reportDueLinks();
        }
        this.#scheduleWake(nowMs);
    }

    /** The room may drop the page at a loss and name its links again a moment after the return, not much later. */
    #getLinksDeadBeforeLoss(nowMs: number): ReadonlyMap<string, WatchedLink> {
        return this.#deadBeforeLoss !== undefined && this.#connected &&
                nowMs < this.#returnedAtMs + LANE_OPENING_LIMIT_MS
            ? this.#deadBeforeLoss
            : new Map();
    }

    #resumeReports(): void {
        const nowMs = this.#input.nowMonotonicMs();
        this.#connected = true;
        this.#returnedAtMs = nowMs;
        this.#watchedLinks = this.#deadBeforeLoss === undefined
            ? new Map()
            : computeLinksAfterReturn(this.#watchedLinks, this.#deadBeforeLoss, nowMs);
        this.observeLinks();
    }

    #suspendReports(): void {
        if (this.#connected) {
            // A server that has not answered may be out of reach since before the lanes closed.
            this.#deadBeforeLoss = this.#questionCount > 0 ? undefined : getDeadLinks(this.#watchedLinks);
        }
        this.#connected = false;
        this.#cancelWake?.();
        this.#cancelWake = undefined;
    }

    async #reportDueLinks(): Promise<void> {
        const askedAtMs = this.#input.nowMonotonicMs();
        this.#questionCount += 1;
        await this.#input.awaitServerAnswer();
        this.#questionCount -= 1;
        if (!this.#connected) {
            return;
        }
        const nowMs = this.#input.nowMonotonicMs();
        if (nowMs > askedAtMs + SERVER_ANSWER_LIMIT_MS) {
            this.#deadBeforeLoss = undefined;
            this.#resumeReports();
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
        return computeReportDueAtMs(link, this.#watchedLinks, this.#reportSentAtMs.get(toReportKey(link)));
    }

    #observeLane(peer: WebRtcConnectionService.Peer): void {
        peer.channel.onRtcCallbacksDo(CALLBACK_ID, {
            onOpen: async () => this.observeLinks(),
            onClose: async () => this.observeLinks()
        });
    }

    #sendReport(link: WatchedLink, nowMs: number): void {
        const reportId = this.#input.newReportId();
        if (this.#input.sendReport({ groupRef: link.groupRef, reportedSessionId: link.peerId, reportId }) === 'sent') {
            this.#reportSentAtMs.set(toReportKey(link), nowMs);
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
