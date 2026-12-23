import type { PeerId } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import type { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import {
    computeReportDueAtMs,
    computeReportsInForce,
    computeWatchedLinks,
    toLinkKey,
    type SentDeadLinkReport,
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
            'knownPeerIds' | 'onRtcPeerLifecycleDo' | 'readPeer' | 'removeRtcPeerLifecycleById'
        >;
        readonly socket: Pick<JsonWebSocketClient, 'onWebsocketCallbacksDo' | 'removeWebsocketCallbackById'>;
        readonly sendReport: (report: Report) => 'sent' | 'not-sent';
        readonly newReportId: () => string;
        readonly timers: Timers;
    }
}

const CALLBACK_ID = 'rtc-dead-link-reporter';
const SEND_RETRY_MS = 1_000;

/**
 * Reports the neighbours of this page's layouts whose lane is dead. It compares the layout with the lanes that are
 * open now, at every change and when a time is due, so no way in which a connection can go away escapes it.
 *
 * It watches only while the page is connected to the server. While it is not, its neighbours close their lanes to it
 * for a good reason, so on its return every link that is not open counts as just named.
 */
export class RtcDeadLinkReporter {
    readonly #input: RtcDeadLinkReporter.Input;
    #watching = false;
    #watchedLinks: ReadonlyMap<string, WatchedLink> = new Map();
    #reports: ReadonlyMap<string, SentDeadLinkReport> = new Map();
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
            onDeleted: (peer, issuer) => this.#observeRemoval(peer, issuer)
        });
        for (const peerId of connections.knownPeerIds()) {
            const peer = connections.readPeer(peerId);
            if (peer) {
                this.#observeLane(peer);
            }
        }
        this.#startWatching();
    }

    stop(): void {
        const { connections, socket } = this.#input;
        this.#stopWatching();
        socket.removeWebsocketCallbackById(CALLBACK_ID);
        connections.removeRtcPeerLifecycleById(CALLBACK_ID);
        for (const peerId of connections.knownPeerIds()) {
            connections.readPeer(peerId)?.channel.removeRtcCallbackById(CALLBACK_ID);
        }
    }

    /** Compares the layouts with the open lanes, and sends the reports that are due. */
    observeLinks(): void {
        if (!this.#watching) {
            return;
        }
        const nowMs = this.#input.timers.nowMs();
        this.#watchedLinks = computeWatchedLinks(this.#watchedLinks, getLayoutLinks(this.#input), nowMs);
        this.#reports = computeReportsInForce(this.#reports, nowMs);
        for (const link of this.#watchedLinks.values()) {
            const dueAtMs = computeReportDueAtMs(link, this.#reports.get(toLinkKey(link)));
            if (dueAtMs !== null && dueAtMs <= nowMs) {
                this.#sendReport(link, nowMs);
            }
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
        this.#reports = new Map([...this.#reports].map(([key, report]) => [key, { ...report, mayBeLost: true }]));
    }

    #observeLane(peer: WebRtcConnectionService.Peer): void {
        peer.channel.onRtcCallbacksDo(CALLBACK_ID, {
            onOpen: async () => this.observeLinks(),
            onClose: async () => this.observeLinks()
        });
    }

    #observeRemoval(peer: WebRtcConnectionService.Peer, issuer: RtcSignalingDiagnostics.TerminationIssuer): void {
        if (issuer === 'disconnect-peer' || issuer === 'explicit-remove') {
            this.#restartOpenedLinks(peer.peerId);
        }
        this.observeLinks();
    }

    /** A link that this page closed itself is set up anew. One that never opened keeps its time. */
    #restartOpenedLinks(peerId: PeerId): void {
        this.#watchedLinks = new Map(
            [...this.#watchedLinks].filter(([, link]) => link.peerId !== peerId || !link.wasOpened)
        );
    }

    #sendReport(link: WatchedLink, nowMs: number): void {
        const key = toLinkKey(link);
        const reportId = this.#reports.get(key)?.reportId ?? this.#input.newReportId();
        if (this.#input.sendReport({ groupRef: link.groupRef, reportedSessionId: link.peerId, reportId }) === 'sent') {
            this.#reports = new Map(this.#reports).set(key, { reportId, sentAtMs: nowMs, mayBeLost: false });
        }
    }

    #scheduleWake(nowMs: number): void {
        this.#cancelWake?.();
        this.#cancelWake = undefined;
        const dueAtMs = [...this.#watchedLinks.values()]
            .map((link) => computeReportDueAtMs(link, this.#reports.get(toLinkKey(link))))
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
