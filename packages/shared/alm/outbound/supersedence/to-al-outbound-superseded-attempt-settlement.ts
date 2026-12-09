import type { ALOutboundEndedSend } from '../admission/sequencing/to-al-outbound-priors-past-superseded.ts';
import type { ALOutboundSettlementFact } from '../al-outbound-message-runtime.ts';

export interface ALOutboundSupersededAttempt {
    readonly msgId: string;
    readonly traceId: string;
    readonly attemptId: string;
}

/**
 * A send attempt a newer message superseded before its carrier ran: settled by its own guard, or by the commit of the
 * replacement that ended it.
 */
export function toALOutboundSupersededAttemptSettlement(
    attempt: ALOutboundSupersededAttempt
): ALOutboundSettlementFact {
    return {
        kind: 'attempt-settled',
        ...attempt,
        outcome: 'superseded',
        submissionAttempted: false,
        detail: 'A newer message superseded this attempt before its carrier ran.',
        willRetry: false
    };
}

/** Each superseded send a replacement's commit ended, settled as its own attempt would have been. */
export function toALOutboundEndedSendSettlements(
    endedSends: readonly ALOutboundEndedSend[]
): readonly ALOutboundSettlementFact[] {
    return endedSends.map((send) =>
        toALOutboundSupersededAttemptSettlement({ msgId: send.msgId, traceId: send.traceId, attemptId: send.effectId })
    );
}
