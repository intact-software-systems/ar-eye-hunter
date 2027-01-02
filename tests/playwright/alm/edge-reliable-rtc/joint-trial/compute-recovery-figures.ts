import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import { computeEdgeTrialMessageOutcomes } from '../run/compute-edge-trial-message-outcomes.ts';
import { computeLateShare } from '../run/compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

/** So long after the slowed page is fast again the room has had time to work off what waited. */
const SETTLED_AFTER_MS = 15_000;
const LATE_MS = 3_000;

/** Of the messages sent once the room had time to recover, without the pairs of the slowed page itself. */
export interface RecoveryFigures {
    readonly pairs: number;
    readonly medianMs: number | 'never' | undefined;
    readonly p95Ms: number | 'never' | undefined;
    readonly shareByServer: number;
    readonly shareLaterThan3s: number;
    /** By the yardstick of #1626's session: a median under 1 s, and less than a tenth later than 3 s. */
    readonly hasRecovered: boolean;
}

/** Undefined when no page was slowed. */
export function computeRecoveryFigures(run: EdgeTrialRun): RecoveryFigures | undefined {
    const { slowPage, participants } = run;
    if (slowPage === undefined) {
        return undefined;
    }
    const slowedId = participants.find(({ name }) => name === slowPage.name)?.sessionId;
    const pairs = computeEdgeTrialMessageOutcomes(run)
        .filter(({ senderId, sentAtMs }) => senderId !== slowedId && sentAtMs >= slowPage.freedAtMs + SETTLED_AFTER_MS)
        .flatMap(({ pairOutcomes }) => pairOutcomes.filter(({ recipientId }) => recipientId !== slowedId));
    const delaysMs = pairs.map(({ arrival }) => arrival?.afterMs ?? Infinity);
    const shareLaterThan3s = computeLateShare(delaysMs, LATE_MS);
    return {
        pairs: pairs.length,
        medianMs: toRankedDelay(delaysMs, 0.5),
        p95Ms: toRankedDelay(delaysMs, 0.95),
        shareByServer: pairs.length === 0
            ? 0
            : pairs.filter(({ arrival }) => arrival?.way === 'ws').length / pairs.length,
        shareLaterThan3s,
        hasRecovered: (computeNearestRank(delaysMs, 0.5) ?? Infinity) < 1_000 && shareLaterThan3s < 0.1
    };
}

/** JSON has no infinity. */
export function toRankedDelay(delaysMs: readonly number[], rank: number): number | 'never' | undefined {
    const delayMs = computeNearestRank(delaysMs, rank);
    return delayMs === Infinity ? 'never' : delayMs;
}
