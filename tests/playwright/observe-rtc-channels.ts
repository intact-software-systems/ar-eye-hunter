import type { FrameDirection, FramePayload } from './page-frame.ts';

/**
 * Calls `record` for every frame of every data channel the page opens or is offered. A received frame `record`
 * answers `withhold` to goes no further: the page's own handlers never see it. It runs in the page: an init script
 * carries its source, so it may use only its own argument and the page's globals.
 */
export function observeRtcChannels(
    record: (channel: RTCDataChannel, direction: FrameDirection, payload: FramePayload) => 'withhold' | void
): void {
    const observed = new WeakSet<RTCDataChannel>();
    const observe = (channel: RTCDataChannel): void => {
        if (observed.has(channel)) {
            return;
        }
        observed.add(channel);
        channel.addEventListener('message', (event) => {
            if (record(channel, 'received', event.data) === 'withhold') {
                event.stopImmediatePropagation();
            }
        });
    };
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, payload: never) {
        record(this, 'sent', payload);
        return send.call(this, payload);
    } as RTCDataChannel['send'];
    const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (
        this: RTCPeerConnection,
        ...args: Parameters<RTCPeerConnection['createDataChannel']>
    ) {
        const channel = createDataChannel.apply(this, args);
        observe(channel);
        return channel;
    };
    const NativePeerConnection = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeerConnection {
        constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
            super(...args);
            this.addEventListener('datachannel', (event) => observe(event.channel));
        }
    };
}
