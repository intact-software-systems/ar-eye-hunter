import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';

interface LimitedPrototype {
    isBackPressured: (dc: RTCDataChannel) => boolean;
}

/** Every RTC channel of the page counts as full from `limitBytes` on, for a send and for the plan of one. */
export function replaceChannelLimit(limitBytes: number): void {
    const prototype = QRtcDataChannel.prototype;
    (prototype as unknown as LimitedPrototype).isBackPressured = (dc) => dc.bufferedAmount >= limitBytes;
    const { readHealth } = prototype;
    prototype.readHealth = function () {
        const health = readHealth.call(this);
        return { ...health, flowControl: { ...health.flowControl, highWatermarkBytes: limitBytes } };
    };
}
