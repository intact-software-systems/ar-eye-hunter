import type { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';

/** A device whose clock agrees with the server's: for a test whose subject is not the difference between them. */
export function createAgreeingRtcSendClocks(): QRtcDataChannel.Clocks {
    return { readServerExpiryEpochMs: () => Date.now(), readDeviceEpochMs: () => Date.now() };
}
