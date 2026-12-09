/** The numbers of the live packets one page received, by packet type. */
export interface LivePacketNumbers {
    readonly preview: number[];
    readonly motion: number[];
}

/** The fault that takes one page's gameplay RTC lane down. */
export interface LiveRtcFault {
    /** Closes every peer connection and keeps each later one from forming an ICE pair. */
    block(): void;
}

/** What the recorder reads of a packet on the lane; other lane traffic carries neither field. */
interface LivePacketTag {
    readonly type?: string;
    readonly number?: number;
}

declare global {
    interface Window {
        __dropworksLiveRtcFault: LiveRtcFault;
        __dropworksLiveRtcReceived: LivePacketNumbers;
    }
}

// Both installers run in the page, so each keeps everything it uses inside its own body. Each wraps whichever
// RTCPeerConnection the page has, so they compose in either order before the page joins a room.

/** `blocked` keeps the lane down from the first connection. */
export function installLiveRtcFault(blocked: boolean): void {
    const peers = new Set<RTCPeerConnection>();
    let iceBlocked = blocked;
    const PagePeerConnection = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends PagePeerConnection {
        constructor(configuration?: RTCConfiguration) {
            // Relay-only without a TURN server gathers no local candidate, so signalling still works but no ICE
            // pair can form.
            super(iceBlocked ? { ...configuration, iceServers: [], iceTransportPolicy: 'relay' } : configuration);
            peers.add(this);
        }
    };
    window.__dropworksLiveRtcFault = {
        block() {
            iceBlocked = true;
            for (const peer of peers) {
                peer.close();
            }
            peers.clear();
        }
    };
}

/** Records the live packets each gameplay RTC lane the page opens receives. */
export function installLiveRtcRecorder(): void {
    const received: LivePacketNumbers = { preview: [], motion: [] };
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
    const PagePeerConnection = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends PagePeerConnection {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            this.addEventListener('datachannel', (event) => record(event.channel));
        }

        override createDataChannel(label: string, options?: RTCDataChannelInit): RTCDataChannel {
            const channel = super.createDataChannel(label, options);
            record(channel);
            return channel;
        }
    };
    window.__dropworksLiveRtcReceived = received;
}
