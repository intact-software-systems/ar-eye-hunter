import type { ALOutboundPlanningAuthority } from '../../alm/outbound/admission/al-outbound-admission-store.ts';

/**
 * Which plan of the session's own message this is; only a new admission's plan reads backpressure (D184). A `leg-admission`
 * is one a fallback carrier can take instead, so it waits for a closed channel only while another is open. `waiting` names
 * the copies of a first dispatch made while no neighbour's channel was open, whichever is open now; nothing sends it.
 */
export type RtcOutgoingPlanStage = 'admission' | 'leg-admission' | 'dequeue' | 'replan' | 'hand-over' | 'waiting';

/** The plans that re-send a stored own message: each re-reads its publish grant (S3-R8); none states hop acceptance. */
export const RTC_STORED_SEND_STAGES: ReadonlySet<RtcOutgoingPlanStage> = new Set(['replan', 'dequeue', 'waiting']);

/** A plan without authority is a new admission's; a retained message is planned with its captured one. */
export function toRtcOutgoingPlanStage(
    authority: ALOutboundPlanningAuthority | undefined,
    fallbackCarrier: 'ws' | undefined
): RtcOutgoingPlanStage {
    if (authority !== undefined) {
        return 'replan';
    }
    return fallbackCarrier === undefined ? 'admission' : 'leg-admission';
}

/** The stage the ordering of the message reads: a plan that nothing sends takes no sequence, as a re-plan. */
export function toRtcMintingStage(stage: RtcOutgoingPlanStage): 'admission' | 'replan' | 'dequeue' | 'hand-over' {
    if (isRtcAdmissionStage(stage)) {
        return 'admission';
    }
    return stage === 'waiting' ? 'replan' : stage;
}

/** Whether a fallback carrier takes the send when this plan answers `no-route`. */
export function isRtcFallbackLegStage(stage: RtcOutgoingPlanStage): boolean {
    return stage === 'leg-admission' || stage === 'hand-over';
}

export function isRtcAdmissionStage(stage: RtcOutgoingPlanStage): stage is 'admission' | 'leg-admission' {
    return stage === 'admission' || stage === 'leg-admission';
}
