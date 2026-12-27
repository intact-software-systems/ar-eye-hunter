import { computeEdgeTrialMessageOutcomes } from './compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialLeaving, EdgeTrialRun, EdgeTrialRunInput } from './run-edge-trial.ts';

const LATE_MS = 3_000;

/** What became of the messages sent near a leave of one kind; pairs are those of the trial's figures. */
export interface EdgeTrialLeaveCounts {
    readonly messages: number;
    /** To the server, after RTC or at once. */
    readonly handedOver: number;
    readonly missed: number;
    readonly laterThan3s: number;
    /** Told failed or expired although every recipient had it. */
    readonly toldUndelivered: number;
    /** Told acknowledged although a counted pair was missed. */
    readonly toldAcknowledged: number;
}

/** By turns, so that each kind is half of the leaves; the seed turns the first one, so that neither always comes first. */
export function resolveEdgeTrialLeaving(
    { leavesAs, seed, leaveCount }: Pick<EdgeTrialRunInput, 'leavesAs' | 'seed'> & { readonly leaveCount: number; }
): EdgeTrialLeaving {
    if (leavesAs === 'closed-context') {
        return leavesAs;
    }
    return (seed + leaveCount) % 2 === 0 ? 'closed-tab' : 'crashed';
}

/**
 * Every message whose sender stayed, under the kind of the leave nearest to its send. A page leaves every second turn of
 * the churn, so a leave is near for one turn before it and one after it, and a message has at most one.
 */
export function computeEdgeTrialLeaves(
    run: EdgeTrialRun
): Readonly<Record<'closed-tab' | 'crashed', EdgeTrialLeaveCounts>> {
    const leaves = run.participants.flatMap(({ leftAtMs, leftBy }) =>
        leftAtMs === undefined ? [] : [{ leftAtMs, leftBy }]
    );
    const handedOver = new Set(
        run.participants.flatMap(({ sends }) => sends).filter((send) => send.handedOver !== undefined)
            .map(({ key }) => key)
    );
    const outcomes = computeEdgeTrialMessageOutcomes(run).map((outcome) => {
        const toDistance = ({ leftAtMs }: { readonly leftAtMs: number; }) => Math.abs(leftAtMs - outcome.sentAtMs);
        const nearest = leaves.toSorted((left, right) => toDistance(left) - toDistance(right))[0];
        const isNear = nearest !== undefined && toDistance(nearest) <= run.input.churnEveryMs;
        return { ...outcome, leftBy: isNear ? nearest.leftBy : undefined };
    });
    const toCounts = (kind: EdgeTrialLeaving): EdgeTrialLeaveCounts => {
        const near = outcomes.filter(({ leftBy }) => leftBy === kind);
        return {
            messages: near.length,
            handedOver: near.filter(({ key }) => handedOver.has(key)).length,
            missed: near.reduce((sum, { missed }) => sum + missed, 0),
            laterThan3s: near.flatMap(({ lateArrivalsMs }) => lateArrivalsMs).filter((ms) => ms > LATE_MS).length,
            toldUndelivered: near.filter(({ falseFailure }) => falseFailure !== undefined).length,
            toldAcknowledged: near.filter(({ falselyAcknowledged }) => falselyAcknowledged).length
        };
    };
    return { 'closed-tab': toCounts('closed-tab'), crashed: toCounts('crashed') };
}
