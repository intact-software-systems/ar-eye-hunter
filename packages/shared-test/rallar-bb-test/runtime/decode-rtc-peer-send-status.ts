import type { RtcDataChannelSendResult } from '../../../shared/webrtc/qrtc-data-channel.ts';

const RTC_PEER_RESULT_STATUSES: readonly RtcDataChannelSendResult['status'][] = [
    'sent',
    'queued',
    'dropped',
    'replaced',
    'closed',
    'cancelled',
    'expired'
];

export function decodeRtcPeerSendStatus(value: string): RtcDataChannelSendResult['status'] | undefined {
    return RTC_PEER_RESULT_STATUSES.find((status) => status === value);
}

export const isRtcPeerSendFailure = (status: RtcDataChannelSendResult['status']): boolean =>
    status === 'closed' || status === 'dropped';
