import type { EdgeTrialFrameSent, EdgeTrialSendRecord, EdgeTrialSettlement } from '../edge-trial-contract.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';

/** The first copies, and the repairs a refusal asked for: no wait of the sender's receipt has a part in them. */
const FIRST_TRY = 0;
/** The try that a receipt wait sent, as its attempt id counts it. */
const TIMEOUT_TRY = /ack-timeout%3A(\d+)%3A/;

/** One player a message names. Every time is in milliseconds since the message was sent. */
export interface RecipientHistory {
    readonly sessionId: string;
    /** `Infinity` for one who stayed. */
    readonly leftAfterMs: number;
    /** When the message first came out at that player, and by what; undefined when it never did. */
    readonly arrival: { readonly afterMs: number; readonly broughtBy: number | 'server'; } | undefined;
    /** When the sender first heard over RTC that this player has it. */
    readonly confirmedAfterMs: number | undefined;
}

export interface RecordedResend {
    /** 1 for the first wait that ran out, whether or not those before it sent a copy. */
    readonly number: number;
    readonly afterMs: number;
}

export interface MessageHistory {
    readonly key: string;
    readonly sentAtMs: number;
    /** When its first copy was given to a link; undefined when RTC never took one. */
    readonly firstLeftAfterMs: number | undefined;
    readonly recipients: readonly RecipientHistory[];
    /** When the sender's receipt was complete, with or without those who had left. */
    readonly completeAfterMs: number | undefined;
    /** Each receipt wait that sent it again. A try that found nobody to send to, or no open link, is not in it. */
    readonly resends: readonly RecordedResend[];
    /** When a refusal made the sender send it again. */
    readonly repairedAfterMs: readonly number[];
    readonly handedOver: { readonly afterMs: number; readonly reason: string; } | undefined;
    /** `Infinity` for a sender who stayed: until then its page can still do something about the message. */
    readonly senderLeftAfterMs: number;
}

export interface SenderHistory {
    readonly sessionId: string;
    readonly messages: readonly MessageHistory[];
}

/** A copy on one link, and the receipt wait it goes back to. */
export interface TracedCopy {
    readonly from: string;
    readonly to: string;
    readonly atMs: number;
    readonly isResend: boolean;
    readonly ownTry: number;
    arrivedAtMs: number | undefined;
}

export function computeSenderHistories(run: EdgeTrialRun): readonly SenderHistory[] {
    const copiesByMessage = traceCopies(run.participants);
    const participantBySession = new Map(run.participants.map((participant) => [participant.sessionId, participant]));
    return run.participants.map((sender) => ({
        sessionId: sender.sessionId,
        messages: sender.sends.filter(({ audience, msgId }) => audience.length > 0 && msgId !== undefined)
            .map((send) =>
                toMessageHistory({
                    sender,
                    send,
                    copies: copiesByMessage.get(send.msgId!) ?? [],
                    participantBySession
                })
            )
    }));
}

interface MessageRecord {
    readonly sender: EdgeTrialParticipant;
    readonly send: EdgeTrialSendRecord;
    readonly copies: readonly TracedCopy[];
    readonly participantBySession: ReadonlyMap<string, EdgeTrialParticipant>;
}

function toMessageHistory({ sender, send, copies, participantBySession }: MessageRecord): MessageHistory {
    const toAfterMs = (atMs: number | undefined) => atMs === undefined ? undefined : atMs - send.atMs;
    const overRtc = sender.settlements.filter(({ msgId, carrier }) => msgId === send.msgId && carrier === 'rtc');
    const receipts = overRtc.filter(({ kind }) => kind === 'acknowledgement');
    const resent = overRtc.filter((settlement) => settlement.outcome === 'sent' && toTry(settlement) > 0);
    const tries = Map.groupBy(resent, toTry);
    return {
        key: send.key,
        sentAtMs: send.atMs,
        firstLeftAfterMs: toAfterMs(overRtc.find(({ outcome }) => outcome === 'sent')?.atMs),
        recipients: send.audience.flatMap((sessionId) => participantBySession.get(sessionId) ?? []).map((player) => ({
            sessionId: player.sessionId,
            leftAfterMs: toAfterMs(player.leftAtMs) ?? Infinity,
            arrival: toArrival({ player, send, copies }),
            confirmedAfterMs: toAfterMs(receipts.find(({ confirmed }) => confirmed!.includes(player.sessionId))?.atMs)
        })),
        completeAfterMs: toAfterMs(receipts.find(({ complete }) => complete)?.atMs),
        resends: [...tries].map(([number, [first]]) => ({ number, afterMs: first!.atMs - send.atMs })),
        repairedAfterMs: overRtc.filter((settlement) =>
            settlement.kind === 'attempt-started' && settlement.reason === 'other-resend'
        ).map(({ atMs }) => atMs - send.atMs),
        handedOver: send.handedOver && {
            afterMs: send.handedOver.atMs - send.atMs,
            reason: send.handedOver.reason
        },
        senderLeftAfterMs: toAfterMs(sender.leftAtMs) ?? Infinity
    };
}

function toArrival({ player, send, copies }: {
    readonly player: EdgeTrialParticipant;
    readonly send: EdgeTrialSendRecord;
    readonly copies: readonly TracedCopy[];
}): RecipientHistory['arrival'] {
    const receipt = player.receipts.find(({ key }) => key === send.key);
    if (receipt === undefined) {
        return undefined;
    }
    const afterMs = receipt.atMs - send.atMs;
    if (receipt.way === 'ws') {
        return { afterMs, broughtBy: 'server' };
    }
    const first = toArrivedAt(player.sessionId, copies)[0];
    return { afterMs, broughtBy: first === undefined ? FIRST_TRY : resolveTry(first, copies) };
}

/** 0 for a first copy, else the number of the receipt wait that sent it again. */
export function toTry({ attemptId }: Pick<EdgeTrialSettlement, 'attemptId'>): number {
    return Number(TIMEOUT_TRY.exec(attemptId ?? '')?.[1] ?? FIRST_TRY);
}

/** The copies that came out at a page, in that order. */
function toArrivedAt(sessionId: string, copies: readonly TracedCopy[]): readonly TracedCopy[] {
    return copies.filter(({ to, arrivedAtMs }) => to === sessionId && arrivedAtMs !== undefined)
        .toSorted((left, right) => left.arrivedAtMs! - right.arrivedAtMs!);
}

/**
 * The sender's try that a copy goes back to. A page passes on the first copy it gets; what it sends once more goes back
 * to the last one that had come by then.
 */
function resolveTry(copy: TracedCopy, copies: readonly TracedCopy[]): number {
    if (copy.ownTry > 0) {
        return copy.ownTry;
    }
    const arrived = toArrivedAt(copy.from, copies).filter(({ arrivedAtMs }) => arrivedAtMs! <= copy.atMs);
    const cause = copy.isResend ? arrived.at(-1) : arrived[0];
    return cause === undefined ? FIRST_TRY : resolveTry(cause, copies);
}

/** A link keeps its order and loses nothing while it lives, so the nth copy it brings is the nth it was given. */
export function traceCopies(
    participants: readonly EdgeTrialParticipant[]
): ReadonlyMap<string, readonly TracedCopy[]> {
    const sent = participants.flatMap((page) => toSentCopies(page).map((copy) => copy));
    const byLink = Map.groupBy(sent, ({ frameId, copy }) => `${copy.from}/${copy.to}/${frameId}`);
    for (const { sessionId, framesArrived } of participants) {
        const arrived = Map.groupBy(
            framesArrived,
            ({ frameId, fromSessionId }) => `${fromSessionId}/${sessionId}/${frameId}`
        );
        for (const [link, arrivals] of arrived) {
            arrivals.forEach(({ atMs }, index) => {
                const copy = byLink.get(link)?.[index]?.copy;
                if (copy !== undefined) {
                    copy.arrivedAtMs = atMs;
                }
            });
        }
    }
    return new Map(
        [...Map.groupBy(sent, ({ frameId }) => frameId)].map(([frameId, copies]) => [
            frameId,
            copies.map(({ copy }) => copy)
        ])
    );
}

/** Each frame on a data channel with the try that sent it: both are noted in the order they happen. */
function toSentCopies(
    { sessionId, framesSent, settlements }: EdgeTrialParticipant
): readonly { readonly frameId: string; readonly copy: TracedCopy; }[] {
    const triesByMessage = Map.groupBy(
        settlements.filter(({ carrier, outcome }) => carrier === 'rtc' && outcome === 'sent'),
        ({ msgId }) => msgId
    );
    const framesByMessage = Map.groupBy(framesSent, ({ frameId }) => frameId);
    return [...framesByMessage].flatMap(([frameId, frames]) =>
        frames.map((frame: EdgeTrialFrameSent, index) => {
            const settlement = triesByMessage.get(frameId)?.[index];
            return {
                frameId,
                copy: {
                    from: sessionId,
                    to: frame.toSessionId,
                    atMs: frame.atMs,
                    isResend: settlement !== undefined && settlement.reason !== 'admission-dispatch',
                    ownTry: settlement === undefined ? FIRST_TRY : toTry(settlement),
                    arrivedAtMs: undefined
                }
            };
        })
    );
}
