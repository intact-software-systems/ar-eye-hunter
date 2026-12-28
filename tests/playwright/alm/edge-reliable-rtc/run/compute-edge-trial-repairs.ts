import type { EdgeTrialResendRecord } from '../edge-trial-contract.ts';
import { computeEdgeTrialFrameWays, type EdgeTrialFrameWays } from './compute-edge-trial-frame-ways.ts';
import {
    computeEdgeTrialMessageOutcomes,
    type EdgeTrialMessageOutcome
} from './compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialRun } from './run-edge-trial.ts';

/**
 * What became of the copy the sender sent first, for a pair that a repair served: it was still under way when the
 * repair came; the data channel into the recipient took it and it never came out; it never got as far as such a
 * channel, whether a page or a link before it stopped it; or the sender's carrier refused the message.
 */
export type EdgeTrialFirstCopyFate =
    | 'still-under-way'
    | 'lost-on-its-last-link'
    | 'stopped-before-its-last-link'
    | 'never-left';

/** A counted pair whose recipient had the message first from a resend or a cache. */
export interface EdgeTrialRepair {
    readonly key: string;
    readonly recipientId: string;
    readonly way: 'resend' | 'cache';
    readonly arrivedAfterMs: number;
    /** From sender to recipient, as the nearest first copy between the two went; undefined when none ever did. */
    readonly hops: number | undefined;
    readonly firstCopy: EdgeTrialFirstCopyFate;
}

/**
 * What a resend was for each recipient it named: that one had the message already, got it by another way after the
 * resend, had it first from a resend, or never got it.
 */
export type EdgeTrialResendUse = 'had-it' | 'came-another-way' | 'repaired-by-it' | 'not-repaired';

export interface EdgeTrialRepairs {
    readonly repairs: readonly EdgeTrialRepair[];
    readonly resendsOwed: Readonly<Record<EdgeTrialResendUse, number>>;
    /** Data and lent frames given to a data channel between two pages that both stayed, each once for a next hop. */
    readonly hopFrames: number;
    /** Of those, the ones that never came out at the other end. */
    readonly hopFramesLost: number;
    /** From the sending page's data channel to the receiving page's, of the ones that came out. */
    readonly hopDelaysMs: readonly number[];
}

export function computeEdgeTrialRepairs(run: EdgeTrialRun): EdgeTrialRepairs {
    const ways = computeEdgeTrialFrameWays(run.participants);
    const leftAtMs = new Map(run.participants.map((page) => [page.sessionId, page.leftAtMs ?? Infinity]));
    const hops = ways.hops.filter(({ from, to, sentAtMs }) =>
        Math.min(leftAtMs.get(from)!, leftAtMs.get(to) ?? 0) > sentAtMs + run.input.pairStayMs
    );
    const outcomes = computeEdgeTrialMessageOutcomes(run);
    return {
        repairs: outcomes.flatMap((outcome) => toRepairs(outcome, run, ways)),
        resendsOwed: countResendUses(run, outcomes),
        hopFrames: hops.length,
        hopFramesLost: hops.filter(({ arrivedAtMs }) => arrivedAtMs === undefined).length,
        hopDelaysMs: hops.flatMap(({ sentAtMs, arrivedAtMs }) =>
            arrivedAtMs === undefined ? [] : [arrivedAtMs - sentAtMs]
        )
    };
}

function toRepairs(
    outcome: EdgeTrialMessageOutcome,
    run: EdgeTrialRun,
    ways: EdgeTrialFrameWays
): readonly EdgeTrialRepair[] {
    const { key, senderId, sentAtMs, pairOutcomes } = outcome;
    return pairOutcomes.flatMap(({ recipientId, arrival }): readonly EdgeTrialRepair[] => {
        if (arrival?.way !== 'resend' && arrival?.way !== 'cache') {
            return [];
        }
        return [{
            key,
            recipientId,
            way: arrival.way,
            arrivedAfterMs: arrival.afterMs,
            hops: ways.resolveHopCount(senderId, recipientId, sentAtMs),
            firstCopy: resolveFirstCopyFate({ key, senderId, recipientId }, run, ways)
        }];
    });
}

function resolveFirstCopyFate(
    { key, senderId, recipientId }: { readonly key: string; readonly senderId: string; readonly recipientId: string; },
    run: EdgeTrialRun,
    ways: EdgeTrialFrameWays
): EdgeTrialFirstCopyFate {
    const sender = run.participants.find(({ sessionId }) => sessionId === senderId)!;
    const firstResendAtMs = sender.resends.find((resend) => resend.key === key)?.atMs ?? Infinity;
    const firstCopyHops = ways.getFirstFrameHops(senderId, key);
    if (firstCopyHops.length === 0 || firstCopyHops[0]!.sentAtMs >= firstResendAtMs) {
        return 'never-left';
    }
    const lastHops = firstCopyHops.filter(({ to }) => to === recipientId);
    if (lastHops.length === 0) {
        return 'stopped-before-its-last-link';
    }
    return lastHops.some(({ arrivedAtMs }) => arrivedAtMs !== undefined) ? 'still-under-way' : 'lost-on-its-last-link';
}

function countResendUses(
    run: EdgeTrialRun,
    outcomes: readonly EdgeTrialMessageOutcome[]
): EdgeTrialRepairs['resendsOwed'] {
    const outcomeByKey = new Map(outcomes.map((outcome) => [outcome.key, outcome]));
    const uses = { 'had-it': 0, 'came-another-way': 0, 'repaired-by-it': 0, 'not-repaired': 0 };
    for (const resend of run.participants.flatMap(({ resends }) => resends)) {
        const outcome = outcomeByKey.get(resend.key);
        for (const pair of outcome?.pairOutcomes.filter(({ recipientId }) => resend.owed.includes(recipientId)) ?? []) {
            uses[resolveResendUse(resend, outcome!.sentAtMs, pair.arrival)] += 1;
        }
    }
    return uses;
}

function resolveResendUse(
    resend: EdgeTrialResendRecord,
    sentAtMs: number,
    arrival: EdgeTrialMessageOutcome['pairOutcomes'][number]['arrival']
): EdgeTrialResendUse {
    if (arrival === undefined) {
        return 'not-repaired';
    }
    if (sentAtMs + arrival.afterMs <= resend.atMs) {
        return 'had-it';
    }
    return arrival.way === 'resend' ? 'repaired-by-it' : 'came-another-way';
}
