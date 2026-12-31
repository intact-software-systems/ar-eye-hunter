import { CONGESTION_REFUSAL } from '../closed-link/compute-closed-link-figures.ts';
import { computeVoidReasons } from '../run/compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

/** The page's own limits, on how often it sends and after too many failures: they are the harness's load, not a way's. */
const LIMIT_REASONS = ['rate-limited', 'circuit-open'] as const;

/**
 * Alike for all ways, and for messages alone. The two ends record a limit as the refusal of a copy. In today's arms such a
 * message goes to the server, and only the hand-over names it. A full channel voids nothing: the two ends record each copy
 * it refused, today's arms only a message that failed for it.
 */
export function computeJointTrialVoidReasons(run: EdgeTrialRun): readonly string[] {
    const refusals = run.participants.flatMap((participant) => Object.keys(participant.refusals));
    const handOverReasons = run.participants.flatMap(({ sends }) => sends)
        .flatMap(({ handedOver }) => handedOver?.reason ?? []);
    return [
        ...new Set([
            ...computeVoidReasons(run).filter((reason) => !CONGESTION_REFUSAL.test(reason)),
            ...refusals.filter((refusal) => LIMIT_REASONS.some((limit) => refusal.includes(limit)))
        ]),
        ...LIMIT_REASONS.flatMap((limit) => {
            const count = handOverReasons.filter((reason) => reason === limit).length;
            return count === 0 ? [] : [`${count} message(s) handed over as ${limit}`];
        })
    ];
}
