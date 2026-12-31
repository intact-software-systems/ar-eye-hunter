import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import { computeEdgeTrialMessageOutcomes } from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import {
    computeSenderHistories,
    type MessageHistory,
    type RecipientHistory,
    type SenderHistory
} from './compute-message-histories.ts';
import { replayWaitRule, type ResendReading, type WaitRuleName } from './replay-wait-rules.ts';

/** Later than this counts as late, and as an RTC leg that would not have ended soon. */
const LATE_MS = 3_000;

/**
 * What came of a resend or a hand-over. `brought-it`: somebody had the message first by it. Else all who still owed a
 * confirmation and were still there had it already, or got it later from a copy sent before this one; or somebody got it
 * only from a later one, or never, so it was tried in vain; or nobody was left.
 */
export type RepairUse = 'brought-it' | 'had-it' | 'was-under-way' | 'only-later-try' | 'never-came' | 'only-gone';

export interface DelayFigures {
    readonly count: number;
    readonly medianMs: number | undefined;
    readonly p95Ms: number | undefined;
    readonly p99Ms: number | undefined;
    readonly over2s: number;
    readonly over3s: number;
    readonly over8s: number;
}

export interface TodaysFigures {
    readonly messages: number;
    readonly resends: number;
    readonly resendUses: Readonly<Record<string, number>>;
    readonly refusalRepairs: number;
    readonly handOvers: Readonly<Record<string, number>>;
    readonly handOverUses: Readonly<Record<string, number>>;
    /** From a message's first copy leaving to one player's confirmation. */
    readonly confirmations: DelayFigures;
    /** The same, to the last player's of a message whose receipt was complete over RTC. */
    readonly completions: DelayFigures;
    /** From the send to the message at a player who stayed. */
    readonly arrivals: DelayFigures;
}

export interface ReplayedFigures {
    readonly messages: number;
    readonly resends: number;
    readonly handOvers: number;
    /** Of those, where everybody who still owed a confirmation and was still there had the message, or it was under way. */
    readonly needlessHandOvers: number;
    readonly rtcEndsBefore3s: number;
    readonly learnedWaitMedianMs: number | undefined;
}

export function computeTodaysFigures(run: EdgeTrialRun): TodaysFigures {
    const messages = computeSenderHistories(run).flatMap((sender) => sender.messages);
    const outcomes = computeEdgeTrialMessageOutcomes(run);
    const handedOver = messages.filter((message) => message.handedOver !== undefined);
    return {
        messages: messages.length,
        resends: messages.reduce((sum, { resends }) => sum + resends.length, 0),
        resendUses: countBy(
            messages.flatMap((message) =>
                message.resends.map(({ number, afterMs }) => resolveRepairUse(message, afterMs, number))
            )
        ),
        refusalRepairs: messages.reduce((sum, { repairedAfterMs }) => sum + repairedAfterMs.length, 0),
        handOvers: countBy(handedOver.map((message) => message.handedOver!.reason)),
        handOverUses: countBy(
            handedOver.filter((message) => message.handedOver!.reason === 'receipt-exhausted')
                .map((message) => resolveRepairUse(message, message.handedOver!.afterMs, 'server'))
        ),
        confirmations: toDelayFigures(
            messages.flatMap(({ firstLeftAfterMs, recipients }) =>
                recipients.flatMap(({ confirmedAfterMs }) =>
                    firstLeftAfterMs === undefined || confirmedAfterMs === undefined
                        ? []
                        : [confirmedAfterMs - firstLeftAfterMs]
                )
            )
        ),
        completions: toDelayFigures(
            messages.flatMap(({ firstLeftAfterMs, completeAfterMs }) =>
                firstLeftAfterMs === undefined || completeAfterMs === undefined
                    ? []
                    : [completeAfterMs - firstLeftAfterMs]
            )
        ),
        arrivals: toDelayFigures(
            outcomes.flatMap(({ pairOutcomes }) =>
                pairOutcomes.flatMap(({ arrival }) => arrival === undefined ? [] : [arrival.afterMs])
            )
        )
    };
}

export function computeReplayedFigures(
    senders: readonly SenderHistory[],
    rule: WaitRuleName,
    reading: ResendReading
): ReplayedFigures {
    const replayed = senders.flatMap((sender) => replayWaitRule(sender, rule, reading));
    const handedOver = replayed.filter(({ isHandedOver }) => isHandedOver);
    return {
        messages: replayed.length,
        resends: replayed.reduce((sum, { resends }) => sum + resends, 0),
        handOvers: handedOver.length,
        needlessHandOvers:
            handedOver.filter(({ message, rtcEndsAfterMs, resends }) =>
                toOwing(message, rtcEndsAfterMs).every(({ arrival }) =>
                    typeof arrival?.broughtBy === 'number' &&
                    (arrival.afterMs <= rtcEndsAfterMs || arrival.broughtBy <= resends)
                )
            ).length,
        rtcEndsBefore3s:
            replayed.filter(({ message, rtcEndsAfterMs }) => rtcEndsAfterMs - message.firstLeftAfterMs! < LATE_MS)
                .length,
        learnedWaitMedianMs: computeNearestRank(replayed.map(({ learnedWaitMs }) => learnedWaitMs), 0.5)
    };
}

/** Who had not confirmed by then and was still in the room. */
function toOwing({ recipients }: MessageHistory, afterMs: number): readonly RecipientHistory[] {
    return recipients.filter(({ confirmedAfterMs, leftAfterMs }) =>
        (confirmedAfterMs ?? Infinity) > afterMs && leftAfterMs > afterMs
    );
}

function resolveRepairUse(message: MessageHistory, afterMs: number, broughtBy: number | 'server'): RepairUse {
    if (message.recipients.some(({ arrival }) => arrival?.broughtBy === broughtBy)) {
        return 'brought-it';
    }
    const owing = toOwing(message, afterMs);
    if (owing.length === 0) {
        return 'only-gone';
    }
    if (owing.every(({ arrival }) => arrival !== undefined && arrival.afterMs <= afterMs)) {
        return 'had-it';
    }
    if (owing.some(({ arrival }) => arrival === undefined)) {
        return 'never-came';
    }
    const toOrder = (by: number | 'server') => by === 'server' ? Infinity : by;
    return owing.every(({ arrival }) => toOrder(arrival!.broughtBy) < toOrder(broughtBy))
        ? 'was-under-way'
        : 'only-later-try';
}

function toDelayFigures(delaysMs: readonly number[]): DelayFigures {
    const countOver = (limitMs: number) => delaysMs.filter((delayMs) => delayMs > limitMs).length;
    return {
        count: delaysMs.length,
        medianMs: computeNearestRank(delaysMs, 0.5),
        p95Ms: computeNearestRank(delaysMs, 0.95),
        p99Ms: computeNearestRank(delaysMs, 0.99),
        over2s: countOver(2_000),
        over3s: countOver(LATE_MS),
        over8s: countOver(8_000)
    };
}

function countBy(names: readonly string[]): Readonly<Record<string, number>> {
    return Object.fromEntries([...Map.groupBy(names, (name) => name)].map(([name, all]) => [name, all.length]));
}
