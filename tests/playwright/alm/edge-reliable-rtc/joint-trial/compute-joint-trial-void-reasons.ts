import { CONGESTION_REFUSAL } from '../closed-link/compute-closed-link-figures.ts';
import { computeVoidReasons } from '../run/compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

/** The page's own limits, on how often it sends and after too many failures: they are the harness's load, not a way's. */
const LIMIT_REASONS = ['rate-limited', 'circuit-open'] as const;

/**
 * Alike for all ways, and for messages alone. The two ends and edge delivery record a limit as the refusal of a copy. In today's arms such a
 * message goes to the server, and only the hand-over names it. A full channel voids nothing: they record each copy
 * it refused, today's arms only a message that failed for it. Where the server takes nothing over, an open circuit voids
 * nothing either: more tries open it, and that is the way's own. `compute-alone-figures.ts` tells it there.
 */
export function computeJointTrialVoidReasons(run: EdgeTrialRun): readonly string[] {
    const limits = isWithoutServer(run.input)
        ? LIMIT_REASONS.filter((limit) => limit !== 'circuit-open')
        : LIMIT_REASONS;
    const refusals = run.participants.flatMap((participant) => Object.keys(participant.refusals));
    const handOverReasons = run.participants.flatMap(({ sends }) => sends)
        .flatMap(({ handedOver }) => handedOver?.reason ?? []);
    return [
        ...new Set([
            ...computeVoidReasons(run).filter((reason) => !CONGESTION_REFUSAL.test(reason)),
            ...refusals.filter((refusal) => limits.some((limit) => refusal.includes(limit)))
        ]),
        ...limits.flatMap((limit) => {
            const count = handOverReasons.filter((reason) => reason === limit).length;
            return count === 0 ? [] : [`${count} message(s) handed over as ${limit}`];
        })
    ];
}

function isWithoutServer({ arm, repair }: EdgeTrialRun['input']): boolean {
    return arm === 'today' || arm === 'edge-delivery' ||
        (arm.startsWith('ends-') && repair.handOverAfterMs === undefined);
}
