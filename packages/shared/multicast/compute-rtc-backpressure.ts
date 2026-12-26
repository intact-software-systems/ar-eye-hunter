import type { RtcDataChannelHealth } from '../webrtc/qrtc-data-channel.ts';

type RtcChannelLoad = Pick<RtcDataChannelHealth, 'bufferedAmount' | 'flowControl'>;

/** Whether a channel holds at or above its high watermark, where a send that may be dropped is (D184). */
export function isRtcChannelFull(channel: RtcChannelLoad): boolean {
    return channel.bufferedAmount >= channel.flowControl.highWatermarkBytes;
}

/**
 * Whether no ready next hop of a message can take it now: there is at least one, and every one's channel is full
 * (D184). A message with no ready next hop is not backpressured; it has no route.
 */
export function computeRtcBackpressure(channelsOfReadyNextHops: readonly RtcChannelLoad[]): boolean {
    return channelsOfReadyNextHops.length > 0 && channelsOfReadyNextHops.every(isRtcChannelFull);
}
