import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import {
    computeEdgeTrialLoadFigures,
    toHundredths,
    type EdgeTrialLoadFigures
} from './compute-edge-trial-load-figures.ts';
import {
    computeEdgeTrialMessageOutcomes,
    type EdgeTrialMessageOutcome
} from './compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from './run-edge-trial.ts';

export interface EdgeTrialDeliveryFigures {
    readonly pairs: number;
    readonly missed: number;
    /** Of those missed: the carrier refused the message at once, and nothing sent it again. No relay had it. */
    readonly missedNeverSent: number;
    /** Of those missed: the message was sent, to a recipient that had just joined. */
    readonly missedByJoiner: number;
    readonly late: number;
    readonly lateMedianMs: number | undefined;
    readonly lateP95Ms: number | undefined;
    readonly states: Readonly<Record<string, number>>;
    /** Messages stated acknowledged although a counted pair of them was missed. */
    readonly falselyAcknowledged: number;
    /** Messages stated failed or expired although every recipient had them and stayed until then. */
    readonly falselyFailed: number;
    /** The same, but a recipient left before the message ended, so it may never have confirmed. */
    readonly failedByLeaver: number;
}

export interface EdgeTrialFigures extends EdgeTrialDeliveryFigures, EdgeTrialLoadFigures {
    /** Every message sent to someone, those of a sender that left too: the frames counted a message are of all of them. */
    readonly messages: number;
    readonly duplicates: number;
    readonly refusals: Readonly<Record<string, number>>;
    readonly errors: readonly string[];
    readonly hostBusyShare: number;
}

export function computeEdgeTrialFigures(run: EdgeTrialRun): EdgeTrialFigures {
    const { participants } = run;
    const messages = participants.flatMap(({ sends }) => sends).filter(({ audience }) => audience.length > 0).length;
    return {
        messages,
        ...computeDeliveryFigures(computeEdgeTrialMessageOutcomes(run)),
        ...computeEdgeTrialLoadFigures(run, messages),
        duplicates: participants.reduce((sum, { receipts }) => sum + countRepeats(receipts), 0),
        refusals: sumCounts(participants.map(({ refusals }) => refusals)),
        errors: [...new Set(participants.flatMap(({ errors, consoleErrors }) => [...errors, ...consoleErrors]))],
        hostBusyShare: toHundredths(run.hostBusyShare)
    };
}

function computeDeliveryFigures(outcomes: readonly EdgeTrialMessageOutcome[]): EdgeTrialDeliveryFigures {
    const sum = (toCount: (outcome: EdgeTrialMessageOutcome) => number) =>
        outcomes.reduce((total, outcome) => total + toCount(outcome), 0);
    const late = outcomes.flatMap(({ lateArrivalsMs }) => lateArrivalsMs);
    return {
        pairs: sum(({ pairs }) => pairs),
        missed: sum(({ missed }) => missed),
        missedNeverSent: sum(({ neverSent, missed }) => neverSent ? missed : 0),
        missedByJoiner: sum(({ missedByJoiner }) => missedByJoiner),
        late: late.length,
        lateMedianMs: computeNearestRank(late, 0.5),
        lateP95Ms: computeNearestRank(late, 0.95),
        states: sumCounts(outcomes.map(({ state }) => ({ [state]: 1 }))),
        falselyAcknowledged: sum(({ falselyAcknowledged }) => Number(falselyAcknowledged)),
        falselyFailed: sum(({ falseFailure }) => Number(falseFailure === 'all-stayed')),
        failedByLeaver: sum(({ falseFailure }) => Number(falseFailure === 'one-left'))
    };
}

/** Messages the application of one page got again. */
function countRepeats(receipts: EdgeTrialParticipant['receipts']): number {
    return receipts.length - new Set(receipts.map(({ key }) => key)).size;
}

export function sumCounts(
    counts: readonly Readonly<Record<string, number>>[]
): Readonly<Record<string, number>> {
    const total: Record<string, number> = {};
    for (const [reason, count] of counts.flatMap((each) => Object.entries(each))) {
        total[reason] = (total[reason] ?? 0) + count;
    }
    return total;
}
