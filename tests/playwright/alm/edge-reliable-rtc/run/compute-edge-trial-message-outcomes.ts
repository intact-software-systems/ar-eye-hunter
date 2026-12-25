import type { EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from './run-edge-trial.ts';

/** A pair counts only when both ends stayed this long after the send: a message is given up after 8 s. */
const PAIR_STAY_MS = 9_000;
/** An arrival later than this was repaired, or waited for a link. */
const LATE_ARRIVAL_MS = 500;
/** A receipt runs out after 8 s, so a send that failed sooner was refused by the carrier and never left the page. */
const REFUSED_WITHIN_MS = 1_000;
/** A pair whose recipient joined this shortly before the send. */
const JUST_JOINED_MS = 3_000;

/** What became of one message whose sender stayed to its end. */
export interface EdgeTrialMessageOutcome {
    readonly sentAtMs: number;
    readonly state: string;
    /** The recipients that stayed to the message's end, each a pair with its sender. */
    readonly pairs: number;
    /** Of those pairs, the ones the message never reached. */
    readonly missed: number;
    /** The carrier refused the message at once and nothing sent it again, so no relay had it. */
    readonly neverSent: boolean;
    /** Of the pairs missed although the message was sent: those whose recipient had just joined. */
    readonly missedByJoiner: number;
    /** How long each late arrival took. */
    readonly lateArrivalsMs: readonly number[];
    /** Stated acknowledged although a counted pair was missed. */
    readonly falselyAcknowledged: boolean;
    /** Stated failed or expired although every recipient had it: they all stayed until then, or a leaver may never have confirmed. */
    readonly falseFailure: 'all-stayed' | 'one-left' | undefined;
}

interface ObservedRoom {
    readonly startedAtMs: number;
    readonly participantBySession: ReadonlyMap<string, EdgeTrialParticipant>;
    /** When each session first got each message key. */
    readonly arrivalsBySession: ReadonlyMap<string, ReadonlyMap<string, number>>;
}

export function computeEdgeTrialMessageOutcomes(run: EdgeTrialRun): readonly EdgeTrialMessageOutcome[] {
    const { participants, startedAtMs } = run;
    const room: ObservedRoom = {
        startedAtMs,
        participantBySession: new Map(participants.map((participant) => [participant.sessionId, participant])),
        arrivalsBySession: new Map(
            participants.map(({ sessionId, receipts }) => [sessionId, toFirstArrivals(receipts)])
        )
    };
    return participants.flatMap((sender) =>
        sender.sends.filter(({ audience, atMs }) => audience.length > 0 && staysAfter(sender, atMs))
            .map((send) => computeMessageOutcome(send, room))
    );
}

function computeMessageOutcome(send: EdgeTrialSendRecord, room: ObservedRoom): EdgeTrialMessageOutcome {
    const { participantBySession, arrivalsBySession, startedAtMs } = room;
    const recipients = send.audience.flatMap((sessionId) => participantBySession.get(sessionId) ?? [])
        .filter((recipient) => staysAfter(recipient, send.atMs));
    const arrivals = recipients.map(({ sessionId }) => arrivalsBySession.get(sessionId)?.get(send.key));
    const losers = recipients.filter((_, index) => arrivals[index] === undefined);
    const neverSent = send.state === 'failed' && send.endedAtMs! - send.atMs < REFUSED_WITHIN_MS;
    return {
        sentAtMs: send.atMs,
        state: send.state,
        pairs: recipients.length,
        missed: losers.length,
        neverSent,
        missedByJoiner: neverSent
            ? 0
            : losers.filter(({ joinedAtMs }) => joinedAtMs > startedAtMs && send.atMs - joinedAtMs < JUST_JOINED_MS)
                .length,
        lateArrivalsMs: arrivals.flatMap((atMs) =>
            atMs !== undefined && atMs - send.atMs > LATE_ARRIVAL_MS ? [atMs - send.atMs] : []
        ),
        falselyAcknowledged: send.state === 'acknowledged' && losers.length > 0,
        falseFailure: resolveFalseFailure(send, room)
    };
}

function resolveFalseFailure(
    send: EdgeTrialSendRecord,
    { participantBySession, arrivalsBySession }: ObservedRoom
): EdgeTrialMessageOutcome['falseFailure'] {
    const endedBadly = send.state === 'failed' || send.state === 'expired';
    if (!endedBadly || !send.audience.every((id) => arrivalsBySession.get(id)?.has(send.key))) {
        return undefined;
    }
    const oneLeft = send.audience.some((id) => (participantBySession.get(id)?.leftAtMs ?? Infinity) < send.endedAtMs!);
    return oneLeft ? 'one-left' : 'all-stayed';
}

function staysAfter(participant: EdgeTrialParticipant, sentAtMs: number): boolean {
    return participant.leftAtMs === undefined || participant.leftAtMs > sentAtMs + PAIR_STAY_MS;
}

function toFirstArrivals(receipts: EdgeTrialParticipant['receipts']): ReadonlyMap<string, number> {
    const arrivals = new Map<string, number>();
    for (const { key, atMs } of receipts) {
        arrivals.set(key, arrivals.get(key) ?? atMs);
    }
    return arrivals;
}
