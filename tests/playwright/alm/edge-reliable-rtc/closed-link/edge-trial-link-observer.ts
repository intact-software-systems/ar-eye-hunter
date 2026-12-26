import { AppTopics, type OverlayInfo } from '@shared/api/api-config.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { RtcDataChannelPayload } from '@shared/webrtc/qrtc-data-channel.ts';

import type { EdgeTrialHop, EdgeTrialLinkObservation, EdgeTrialRoomView } from '../edge-trial-contract.ts';
import { toEdgeTrialHop, type ObservedFrame } from './to-edge-trial-hop.ts';

const OBSERVER_ID = 'edge-trial-link-observer';
const VIEW_INTERVAL_MS = 50;

export interface EdgeTrialLinkObserverDependencies {
    readonly connections: WebRtcConnectionService;
    readonly selfSessionId: string;
    readonly readLayout: () => OverlayInfo | undefined;
}

/** Notes what the page itself sees of its links: its layout, whom it can send to, and each trial frame it sends or gets. */
export class EdgeTrialLinkObserver {
    private readonly dependencies: EdgeTrialLinkObserverDependencies;
    private readonly roomViews: EdgeTrialRoomView[] = [];
    private readonly hops: EdgeTrialHop[] = [];
    private readonly deadLinkReportsAtMs: number[] = [];

    constructor(dependencies: EdgeTrialLinkObserverDependencies) {
        this.dependencies = dependencies;
    }

    /** Starts before the page has a link, since a connection is observed from its creation on. */
    start(): void {
        this.dependencies.connections.onRtcPeerLifecycleDo(OBSERVER_ID, {
            onCreated: ({ peerId, channel }) => {
                channel.onRawMessageDo(OBSERVER_ID, {
                    onMessage: async (serialized) => this.noteFrame(serialized, 'received', peerId)
                });
            },
            onDeleted: () => {}
        });
        this.observeSentFrames();
        this.observeDeadLinkReports();
        setInterval(() => this.noteRoomView(), VIEW_INTERVAL_MS);
    }

    readObservation(): Omit<EdgeTrialLinkObservation, 'probeSends' | 'probeReceipts'> {
        return { roomViews: this.roomViews, hops: this.hops, deadLinkReportsAtMs: this.deadLinkReportsAtMs };
    }

    private observeSentFrames(): void {
        const noteSent = (channel: RTCDataChannel, serialized: string | ArrayBuffer) => {
            const { connections } = this.dependencies;
            const peerId = connections.knownPeerIds()
                .find((id) => connections.readPeer(id)?.channel.status.dc === channel);
            if (peerId !== undefined) {
                this.noteFrame(serialized, 'sent', peerId);
            }
        };
        const { send } = RTCDataChannel.prototype;
        RTCDataChannel.prototype.send = function (this: RTCDataChannel, serialized: string | ArrayBuffer) {
            noteSent(this, serialized);
            Reflect.apply(send, this, [serialized]);
        } as RTCDataChannel['send'];
    }

    private observeDeadLinkReports(): void {
        const noteReport = () => this.deadLinkReportsAtMs.push(Date.now());
        const { send } = WebSocket.prototype;
        WebSocket.prototype.send = function (this: WebSocket, text: string) {
            if (text.includes(`"typeId":"${AppTopics.rtcDeadLink}"`)) {
                noteReport();
            }
            send.call(this, text);
        } as WebSocket['send'];
    }

    private noteFrame(
        serialized: RtcDataChannelPayload,
        direction: ObservedFrame['direction'],
        peerSessionId: string
    ): void {
        if (typeof serialized !== 'string') {
            return;
        }
        const { selfSessionId } = this.dependencies;
        const hop = toEdgeTrialHop({ serialized, direction, selfSessionId, peerSessionId, atMs: Date.now() });
        if (hop !== undefined) {
            this.hops.push(hop);
        }
    }

    private noteRoomView(): void {
        const layout = this.dependencies.readLayout();
        const readyPeerIds = this.dependencies.connections.readyPeerIdsForLane().toSorted();
        const last = this.roomViews.at(-1);
        if (
            last === undefined || last.layoutVersion !== layout?.overlayVersion ||
            last.readyPeerIds.join() !== readyPeerIds.join()
        ) {
            this.roomViews.push({
                atMs: Date.now(),
                layoutVersion: layout?.overlayVersion,
                nextHopsBySessionId: layout?.nextHopsBySessionId ?? {},
                readyPeerIds
            });
        }
    }
}
