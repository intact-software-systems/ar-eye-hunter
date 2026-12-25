/** Which plan of the session's own message this is; only a new admission's plan reads backpressure (D184). */
export type RtcOutgoingPlanStage = 'admission' | 'dequeue' | 'replan' | 'hand-over';

/** The plans that re-send a stored own message: each re-reads its publish grant (S3-R8); none states hop acceptance. */
export const RTC_STORED_SEND_STAGES: ReadonlySet<RtcOutgoingPlanStage> = new Set(['replan', 'dequeue']);
