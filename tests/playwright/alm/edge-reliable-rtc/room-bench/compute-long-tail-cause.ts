import { computeEdgeTrialMessageOutcomes } from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

/** A pair this late waited for all of today's resends, or for something else than a resend. */
export const LONG_TAIL_MS = 5_000;
/** When the server brings a message whose three resends over RTC all failed. */
const HAND_OVER_FROM_MS = 7_500;
const HAND_OVER_TO_MS = 8_700;
const JUST_JOINED_MS = 3_000;
/** Before the first resend, so a later frame of the same message is a resend. */
const FIRST_COPY_ENDS_MS = 1_900;

export interface LongTailCause {
    readonly pairs: number;
    /** Brought by the server at the time of its hand-over. */
    readonly byHandOver: number;
    /** The recipient had joined shortly before the send. */
    readonly toJoiner: number;
    /** The message was resent, and no copy came to the recipient over RTC before the server's did. */
    readonly noResendReached: number;
    /** Of those: every page that a resend reached had the message already. */
    readonly resendsEndedAtHolders: number;
}

export function computeLongTailCause(run: EdgeTrialRun): LongTailCause {
    const participantBySession = new Map(run.participants.map((participant) => [participant.sessionId, participant]));
    const arrivalAtMs = new Map(
        run.participants.flatMap(({ sessionId, framesArrived }) =>
            framesArrived.toReversed().map(({ frameId, atMs }) => [`${sessionId}/${frameId}`, atMs] as const)
        )
    );
    const framesByKey = Map.groupBy(
        run.participants.flatMap(({ framesSent }) =>
            framesSent.flatMap((frame) => frame.keys.map((key) => ({ key, frame })))
        ),
        ({ key }) => key
    );
    const cause = { pairs: 0, byHandOver: 0, toJoiner: 0, noResendReached: 0, resendsEndedAtHolders: 0 };
    for (const { key, sentAtMs, pairOutcomes } of computeEdgeTrialMessageOutcomes(run)) {
        for (const { recipientId, arrival } of pairOutcomes) {
            if (arrival === undefined || arrival.afterMs <= LONG_TAIL_MS) {
                continue;
            }
            const frames = (framesByKey.get(key) ?? []).map(({ frame }) => frame);
            const resends = frames.filter(({ atMs }) => atMs > sentAtMs + FIRST_COPY_ENDS_MS);
            const deliveredAtMs = sentAtMs + arrival.afterMs;
            const reached = frames.some(({ frameId }) =>
                (arrivalAtMs.get(`${recipientId}/${frameId}`) ?? Infinity) <= deliveredAtMs
            );
            const endedAtHolders = resends.every(({ frameId, toSessionId, atMs }) =>
                (arrivalAtMs.get(`${toSessionId}/${frameId}`) ?? Infinity) < atMs
            );
            const isMissedByResends = resends.length > 0 && !reached;
            cause.pairs += 1;
            cause.byHandOver += Number(
                arrival.way === 'ws' && arrival.afterMs >= HAND_OVER_FROM_MS && arrival.afterMs <= HAND_OVER_TO_MS
            );
            cause.toJoiner += Number(sentAtMs - participantBySession.get(recipientId)!.joinedAtMs < JUST_JOINED_MS);
            cause.noResendReached += Number(isMissedByResends);
            cause.resendsEndedAtHolders += Number(isMissedByResends && endedAtHolders);
        }
    }
    return cause;
}
