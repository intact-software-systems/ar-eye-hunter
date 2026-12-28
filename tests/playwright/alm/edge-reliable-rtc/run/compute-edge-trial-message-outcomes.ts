import type { EdgeTrialReceiptRecord, EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from './run-edge-trial.ts';

/** An arrival later than this was repaired, or waited for a link. */
const LATE_ARRIVAL_MS = 500;
/** A receipt runs out after 8 s, so a send that failed sooner was refused by the carrier and never left the page. */
const REFUSED_WITHIN_MS = 1_000;
/** A pair whose recipient joined this shortly before the send. */
const JUST_JOINED_MS = 3_000;

/** One recipient that stayed to the message's end. */
export interface EdgeTrialPairOutcome {
    readonly recipientId: string;
    /** Undefined when the message never reached it. */
    readonly arrival: { readonly afterMs: number; readonly way: EdgeTrialReceiptRecord['way']; } | undefined;
}

/** What became of one message whose sender stayed to its end. */
export interface EdgeTrialMessageOutcome {
    readonly key: string;
    readonly senderId: string;
    readonly sentAtMs: number;
    readonly pairOutcomes: readonly EdgeTrialPairOutcome[];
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
    readonly pairStayMs: number;
    readonly participantBySession: ReadonlyMap<string, EdgeTrialParticipant>;
    /** How each session first got each message key. */
    readonly arrivalsBySession: ReadonlyMap<string, ReadonlyMap<string, EdgeTrialReceiptRecord>>;
}

export function computeEdgeTrialMessageOutcomes(run: EdgeTrialRun): readonly EdgeTrialMessageOutcome[] {
    const { participants, startedAtMs, input: { pairStayMs } } = run;
    const room: ObservedRoom = {
        pairStayMs,
        startedAtMs,
        participantBySession: new Map(participants.map((participant) => [participant.sessionId, participant])),
        arrivalsBySession: new Map(
            participants.map(({ sessionId, receipts }) => [sessionId, toFirstArrivals(receipts)])
        )
    };
    return participants.flatMap((sender) =>
        sender.sends.filter(({ audience, atMs }) => audience.length > 0 && staysAfter(sender, atMs + pairStayMs))
            .map((send) => computeMessageOutcome(sender.sessionId, send, room))
    );
}

function computeMessageOutcome(
    senderId: string,
    send: EdgeTrialSendRecord,
    room: ObservedRoom
): EdgeTrialMessageOutcome {
    const { participantBySession, arrivalsBySession, startedAtMs, pairStayMs } = room;
    const recipients = send.audience.flatMap((sessionId) => participantBySession.get(sessionId) ?? [])
        .filter((recipient) => staysAfter(recipient, send.atMs + pairStayMs));
    const pairOutcomes = recipients.map(({ sessionId }) => {
        const receipt = arrivalsBySession.get(sessionId)?.get(send.key);
        const arrival = receipt && { afterMs: receipt.atMs - send.atMs, way: receipt.way };
        return { recipientId: sessionId, arrival };
    });
    const losers = recipients.filter((_, index) => pairOutcomes[index]!.arrival === undefined);
    const neverSent = send.state === 'failed' && send.endedAtMs! - send.atMs < REFUSED_WITHIN_MS;
    return {
        key: send.key,
        senderId,
        sentAtMs: send.atMs,
        pairOutcomes,
        state: send.state,
        pairs: recipients.length,
        missed: losers.length,
        neverSent,
        missedByJoiner: neverSent
            ? 0
            : losers.filter(({ joinedAtMs }) => joinedAtMs > startedAtMs && send.atMs - joinedAtMs < JUST_JOINED_MS)
                .length,
        lateArrivalsMs: pairOutcomes.flatMap(({ arrival }) =>
            arrival !== undefined && arrival.afterMs > LATE_ARRIVAL_MS ? [arrival.afterMs] : []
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

function staysAfter(participant: EdgeTrialParticipant, atMs: number): boolean {
    return participant.leftAtMs === undefined || participant.leftAtMs > atMs;
}

function toFirstArrivals(receipts: EdgeTrialParticipant['receipts']): ReadonlyMap<string, EdgeTrialReceiptRecord> {
    const arrivals = new Map<string, EdgeTrialReceiptRecord>();
    for (const receipt of receipts) {
        arrivals.set(receipt.key, arrivals.get(receipt.key) ?? receipt);
    }
    return arrivals;
}
