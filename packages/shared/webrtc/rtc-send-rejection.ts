/** Why a send never reached the native channel. */
export interface RtcSendRejection {
    readonly status: 'cancelled' | 'expired' | 'closed';
    readonly reason: string;
}

/** Without a server time the deadline cannot be judged, so the send is refused, and never called expired. */
export function computeRtcDeadlineRejection(
    expiresAtEpochMs: number,
    serverExpiryEpochMs: number | undefined
): RtcSendRejection | undefined {
    if (serverExpiryEpochMs === undefined) {
        return { status: 'closed', reason: 'Server time is unavailable to judge the send deadline' };
    }
    return expiresAtEpochMs <= serverExpiryEpochMs
        ? { status: 'expired', reason: 'Send deadline elapsed before native submission' }
        : undefined;
}
