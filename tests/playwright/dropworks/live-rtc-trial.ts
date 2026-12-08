/** Live packets one page received on its gameplay RTC lane, and the fault that takes that lane down. */
export interface LiveRtcTrial {
    readonly received: {
        readonly preview: number[];
        readonly motion: number[];
    };
    /** Closes every peer connection and keeps each later one from forming an ICE pair. */
    block(): void;
}

/** What the trial reads of a packet on the lane; other lane traffic carries neither field. */
interface LivePacketTag {
    readonly type?: string;
    readonly number?: number;
}

declare global {
    interface Window {
        __dropworksLiveRtcTrial: LiveRtcTrial;
    }
}

/** Installed before the page joins a room; `blocked` keeps the lane down from the first connection. */
export function installLiveRtcTrial(blocked: boolean): void {
    const peers = new Set<RTCPeerConnection>();
    let iceBlocked = blocked;
    const received: LiveRtcTrial['received'] = { preview: [], motion: [] };
    const record = (channel: RTCDataChannel): void => {
        if (channel.label !== 'rtc-realtime') {
            return;
        }
        channel.addEventListener('message', (event: MessageEvent<string>) => {
            const { type, number }: LivePacketTag = JSON.parse(event.data);
            if ((type === 'preview' || type === 'motion') && number !== undefined) {
                received[type].push(number);
            }
        });
    };
    const NativePeerConnection = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeerConnection {
        constructor(configuration?: RTCConfiguration) {
            // Relay-only without a TURN server gathers no local candidate, so signalling still works but no ICE
            // pair can form.
            super(iceBlocked ? { ...configuration, iceServers: [], iceTransportPolicy: 'relay' } : configuration);
            peers.add(this);
            this.addEventListener('datachannel', (event) => record(event.channel));
        }

        override createDataChannel(label: string, options?: RTCDataChannelInit): RTCDataChannel {
            const channel = super.createDataChannel(label, options);
            record(channel);
            return channel;
        }
    };
    window.__dropworksLiveRtcTrial = {
        received,
        block() {
            iceBlocked = true;
            for (const peer of peers) {
                peer.close();
            }
            peers.clear();
        }
    };
}
