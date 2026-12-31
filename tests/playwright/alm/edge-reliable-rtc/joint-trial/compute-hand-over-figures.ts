import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import type { EdgeTrialHandOver, EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import { toTry } from '../resend-wait/compute-message-histories.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';

export interface HandOverKindFigures {
    readonly count: number;
    /** From the send. */
    readonly medianAfterMs: number | undefined;
    readonly latestAfterMs: number | undefined;
    /** Everybody on the list had the message when it was handed over. */
    readonly needless: number;
    /** Everybody still there had it, and somebody who had left did not: the server cannot reach that one either. */
    readonly onlyForLeavers: number;
}

export interface HandOverFigures {
    readonly count: number;
    readonly byReason: Readonly<Record<string, number>>;
    readonly afterWait: HandOverKindFigures;
    /** RTC refused a first copy. */
    readonly refusedAtOnce: HandOverKindFigures;
    /** RTC refused a resend, so a wait had run out before. */
    readonly refusedLater: HandOverKindFigures;
}

type HandOverKind = 'afterWait' | 'refusedAtOnce' | 'refusedLater';

interface JudgedHandOver {
    readonly kind: HandOverKind;
    readonly reason: string;
    readonly afterMs: number;
    readonly use: 'needless' | 'only-for-leavers' | 'needed';
}

/** An end of waiting in today's arms, and in those of the two ends. Every other reason is a refusal. */
const WAIT_ENDS: readonly string[] = ['receipt-exhausted', 'not-yet-in-sync-exhausted', 'unanswered'];
const LATER_REFUSAL = 'resend-refused';

export function computeHandOverFigures(run: EdgeTrialRun): HandOverFigures {
    const handOvers = run.participants.flatMap((sender) =>
        sender.sends.flatMap((send) =>
            send.handedOver === undefined ? [] : [toJudged({ sender, send, handedOver: send.handedOver, run })]
        )
    );
    const toFigures = (kind: HandOverKind) => toKindFigures(handOvers.filter((handOver) => handOver.kind === kind));
    return {
        count: handOvers.length,
        byReason: Object.fromEntries(
            [...Map.groupBy(handOvers, ({ reason }) => reason)].map(([reason, all]) => [reason, all.length])
        ),
        afterWait: toFigures('afterWait'),
        refusedAtOnce: toFigures('refusedAtOnce'),
        refusedLater: toFigures('refusedLater')
    };
}

function toJudged({ sender, send, handedOver, run }: {
    readonly sender: EdgeTrialParticipant;
    readonly send: EdgeTrialSendRecord;
    readonly handedOver: EdgeTrialHandOver;
    readonly run: EdgeTrialRun;
}): JudgedHandOver {
    // The hand-over is noted a few ms after the server got it, so the copy it brings may come before the note.
    const lacking = run.participants.filter(({ sessionId, receipts }) =>
        send.audience.includes(sessionId) &&
        !receipts.some(({ key, atMs, way }) => key === send.key && way !== 'ws' && atMs <= handedOver.atMs)
    );
    const isGone = ({ leftAtMs }: EdgeTrialParticipant) => leftAtMs !== undefined && leftAtMs <= handedOver.atMs;
    return {
        kind: resolveKind(sender, send, handedOver),
        reason: handedOver.reason,
        afterMs: handedOver.atMs - send.atMs,
        use: lacking.length === 0 ? 'needless' : lacking.every(isGone) ? 'only-for-leavers' : 'needed'
    };
}

function resolveKind(
    { settlements }: EdgeTrialParticipant,
    { msgId }: EdgeTrialSendRecord,
    { reason, atMs }: EdgeTrialHandOver
): HandOverKind {
    if (WAIT_ENDS.includes(reason)) {
        return 'afterWait';
    }
    const waitedBefore = settlements.some((settlement) =>
        settlement.msgId === msgId && settlement.carrier === 'rtc' && settlement.atMs <= atMs && toTry(settlement) > 0
    );
    return waitedBefore || reason === LATER_REFUSAL ? 'refusedLater' : 'refusedAtOnce';
}

function toKindFigures(handOvers: readonly JudgedHandOver[]): HandOverKindFigures {
    const afterMs = handOvers.map((handOver) => handOver.afterMs);
    return {
        count: handOvers.length,
        medianAfterMs: computeNearestRank(afterMs, 0.5),
        latestAfterMs: computeNearestRank(afterMs, 1),
        needless: handOvers.filter(({ use }) => use === 'needless').length,
        onlyForLeavers: handOvers.filter(({ use }) => use === 'only-for-leavers').length
    };
}
