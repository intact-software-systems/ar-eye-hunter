import { CONGESTION_REFUSAL, countFramesOverClosedLink } from '../closed-link/compute-closed-link-figures.ts';
import { EDGE_TRIAL_PAGE_PORT, type EdgeTrialArm } from '../edge-trial-contract.ts';
import { computeEdgeTrialFigures, type EdgeTrialFigures } from './compute-edge-trial-figures.ts';
import { computeEdgeTrialMessageOutcomes } from './compute-edge-trial-message-outcomes.ts';
import { computeEdgeTrialRepairs, type EdgeTrialRepairs } from './compute-edge-trial-repairs.ts';
import type { EdgeTrialRun } from './run-edge-trial.ts';

/** Above this the run measures the machine. */
const MOST_HOST_BUSY_SHARE = 0.9;
/** A refusal's text names its reason: `rate-limited` or `ordered-track-rate`. `no-route` voids nothing. */
const RATE_REFUSAL = /rate/;

/** One stored run with what the judgement reads of it. */
export interface JudgedEdgeTrialRun {
    /** Names what one table compares: a directory's runs of one room size and send rate. */
    readonly setting: string;
    readonly pageCount: number;
    /** The arms of a round share it. */
    readonly seed: number;
    readonly arm: EdgeTrialArm;
    readonly figures: EdgeTrialFigures;
    /** Of every counted pair, from the send to the first arrival; infinite for a pair that was missed. */
    readonly pairDelaysMs: readonly number[];
    readonly repairs: EdgeTrialRepairs;
    readonly voidReasons: readonly string[];
}

export interface EdgeTrialRound {
    readonly setting: string;
    readonly pageCount: number;
    readonly seed: number;
    /** In the order of the judged arms. */
    readonly runs: readonly JudgedEdgeTrialRun[];
    readonly verdict: 'counted' | 'void' | 'incomplete';
}

export function toJudgedEdgeTrialRun(directory: string, run: EdgeTrialRun): JudgedEdgeTrialRun {
    const { arm, condition, pageCount, seed, sendIntervalMs } = run.input;
    return {
        setting: `${directory}: ${condition}, ${pageCount} pages, one message each every ${sendIntervalMs} ms`,
        pageCount,
        seed,
        arm,
        figures: computeEdgeTrialFigures(run),
        pairDelaysMs: computeEdgeTrialMessageOutcomes(run)
            .flatMap(({ pairOutcomes }) => pairOutcomes.map(({ arrival }) => arrival?.afterMs ?? Infinity)),
        repairs: computeEdgeTrialRepairs(run),
        voidReasons: computeVoidReasons(run)
    };
}

/** A congestion refusal voids a run on the good network alone: on a bad one a full channel is what the run measures. */
export function computeVoidReasons(run: EdgeTrialRun): readonly string[] {
    const { closedLink, input, participants, hostBusyShare, network } = run;
    const refusals = new Set(participants.flatMap(({ sessionId, refusals: counts }) =>
        // A closed link fills its ends' queues: that is measured, not a fault of the run.
        Object.keys(counts).filter((reason) =>
            !(CONGESTION_REFUSAL.test(reason) && closedLink?.effect.link.includes(sessionId))
        )
    ));
    const framesOverClosedLink = countFramesOverClosedLink(run);
    const relayedHosts = [EDGE_TRIAL_PAGE_PORT, input.port].map((port) => `localhost:${port}`);
    const otherHosts = new Set(participants.flatMap(({ contactedHosts }) => contactedHosts))
        .difference(new Set(relayedHosts));
    return [
        ...[...refusals].filter((reason) =>
            RATE_REFUSAL.test(reason) || (network.condition === 'good' && CONGESTION_REFUSAL.test(reason))
        ),
        ...(hostBusyShare > MOST_HOST_BUSY_SHARE ? [`host ${(hostBusyShare * 100).toFixed(1)} % busy`] : []),
        ...(framesOverClosedLink > 0 ? [`${framesOverClosedLink} frame(s) over the closed link`] : []),
        ...network.bypassIssues,
        ...[...otherHosts].map((host) => `a page contacted ${host} past the relay`)
    ];
}

/** A void run voids every arm of its round, since the arms are compared round by round. */
export function computeEdgeTrialRounds(
    runs: readonly JudgedEdgeTrialRun[],
    arms: readonly EdgeTrialArm[]
): readonly EdgeTrialRound[] {
    const judged = runs.filter(({ arm }) => arms.includes(arm));
    return Object.values(Object.groupBy(judged, ({ setting, seed }) => `${setting}#${seed}`)).map((group) => {
        const { setting, pageCount, seed } = group![0]!;
        const ordered = arms.flatMap((arm) => group!.find((run) => run.arm === arm) ?? []);
        return { setting, pageCount, seed, runs: ordered, verdict: resolveVerdict(ordered, arms.length) };
    });
}

function resolveVerdict(runs: readonly JudgedEdgeTrialRun[], armCount: number): EdgeTrialRound['verdict'] {
    if (runs.length < armCount) {
        return 'incomplete';
    }
    return runs.some(({ voidReasons }) => voidReasons.length > 0) ? 'void' : 'counted';
}

/** Pairs the message was sent to and never reached; those never sent are the carrier's refusals, and counted apart. */
export function computeSentAndLost({ missed, missedNeverSent }: EdgeTrialFigures): number {
    return missed - missedNeverSent;
}

/** The share of all counted pairs that took longer than `lateMs`, a missed pair among them. */
export function computeLateShare(pairDelaysMs: readonly number[], lateMs: number): number {
    return pairDelaysMs.filter((delayMs) => delayMs > lateMs).length / pairDelaysMs.length;
}

/**
 * The exact one-sided sign-flip test: were each round's difference as likely to fall the other way, the share of all
 * signings whose sum is at least the one seen. It lists every signing, so it is meant for some twenty rounds at most.
 */
export function computeSignFlipPValue(differences: readonly number[]): number | undefined {
    if (differences.length === 0) {
        return undefined;
    }
    const sums = differences.reduce<readonly number[]>(
        (partial, difference) => partial.flatMap((sum) => [sum + difference, sum - difference]),
        [0]
    );
    const [seen] = sums;
    // Sums that are equal on paper differ in their last digits by the order of their terms.
    return sums.filter((sum) => sum >= seen! - 1e-12).length / sums.length;
}
