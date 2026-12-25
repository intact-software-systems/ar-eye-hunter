import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    type ALOutboundSettledSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { RtcRoomSnapshotAdmission } from './rtc-room-snapshot-admission.ts';

/** What the room authority at the send answers for a copy it does not let go now; undefined for one it does. */
export function toRtcDispatchRefusal(
    admission: RtcRoomSnapshotAdmission,
    isOriginCopy: boolean
): ALOutboundSettledSendResult | undefined {
    // An admitted origin keeps its captured edge until its own deadline. Current topology
    // still denies native submission; a later attempt must pass this same authority check.
    if (
        admission.kind === 'pending' ||
        (admission.kind === 'unauthorized' && admission.cause === 'edge-unavailable' && isOriginCopy)
    ) {
        return {
            status: 'not-ready',
            submissionAttempted: false,
            reason: admission.reason,
            retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS
        };
    }
    if (admission.kind === 'unauthorized') {
        return { status: 'no-targets', submissionAttempted: false, reason: admission.reason };
    }
    return undefined;
}
