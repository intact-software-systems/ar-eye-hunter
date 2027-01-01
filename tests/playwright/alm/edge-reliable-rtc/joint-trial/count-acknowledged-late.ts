import type { EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import { computeEdgeTrialMessageOutcomes } from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';
import { toFirstCopyTimes } from './to-first-copy-times.ts';

/**
 * Messages told `acknowledged` later than `lateMs` after their first copy left: of the senders who stayed, and without
 * those of the slowed page and those that it alone had not confirmed by then, as the cases of truth count.
 */
export function countAcknowledgedLate(run: EdgeTrialRun, lateMs: number): number {
    const { participants, slowPage } = run;
    const slowedId = participants.find(({ name }) => name === slowPage?.name)?.sessionId;
    const senderById = new Map(participants.map((participant) => [participant.sessionId, participant]));
    const firstCopyAtMs = toFirstCopyTimes(participants);
    return computeEdgeTrialMessageOutcomes(run).filter(({ key, senderId, state }) => {
        const sender = senderById.get(senderId)!;
        const send = sender.sends.find((each) => each.key === key)!;
        const lateFromMs = (firstCopyAtMs.get(key) ?? Infinity) + lateMs;
        if (state !== 'acknowledged' || senderId === slowedId || send.endedAtMs! <= lateFromMs) {
            return false;
        }
        const unconfirmed = toUnconfirmedAt(sender, send, lateFromMs);
        return slowedId === undefined || unconfirmed.length !== 1 || unconfirmed[0] !== slowedId;
    }).length;
}

function toUnconfirmedAt(
    { settlements }: EdgeTrialParticipant,
    { msgId, audience }: EdgeTrialSendRecord,
    atMs: number
): readonly string[] {
    const confirmed = new Set(
        settlements.filter((settlement) => settlement.msgId === msgId && settlement.atMs <= atMs)
            .flatMap((settlement) => settlement.confirmed ?? [])
    );
    return audience.filter((sessionId) => !confirmed.has(sessionId));
}
