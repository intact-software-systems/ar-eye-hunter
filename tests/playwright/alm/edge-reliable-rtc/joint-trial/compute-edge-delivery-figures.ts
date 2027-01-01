import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

/** What the product's own edge delivery did inside; no other way has any of it. */
export interface EdgeDeliveryFigures {
    /** Messages that it left to today's way, whose relays then answered for them. */
    readonly sentTodaysWay: number;
    /** By the carrier's verdict. */
    readonly refusedFirstCopiesByReason: Readonly<Record<string, number>>;
    readonly refusedLaterCopiesByReason: Readonly<Record<string, number>>;
    /** Copies that a newer one replaced while they waited in the carrier: nobody refused them. */
    readonly replacedCopies: {
        readonly first: number;
        readonly later: number;
        /** Of both, those that had left for one neighbour and waited for another. */
        readonly hadLeft: number;
    };
    /** Copies that the carrier gave up by itself after it had taken them. */
    readonly givenUpCopies: number;
    /** Messages whose end moved since their page had stood still, and by how much the most. */
    readonly movedEnds: number;
    readonly mostMovedByMs: number;
}

/** Undefined for a run of any other arm. */
export function computeEdgeDeliveryFigures({ participants }: EdgeTrialRun): EdgeDeliveryFigures | undefined {
    const observed = participants.flatMap(({ edgeDelivery }) => edgeDelivery ?? []);
    if (observed.length < participants.length) {
        return undefined;
    }
    const refused = observed.flatMap(({ refusedCopies }) => refusedCopies);
    const withdrawn = observed.flatMap(({ withdrawnCopies }) => withdrawnCopies);
    const replaced = withdrawn.filter(({ by }) => by === 'newer-copy');
    const movedEnds = observed.flatMap((each) => each.movedEnds);
    return {
        sentTodaysWay: observed.reduce((sum, { todaysWayMsgIds }) => sum + todaysWayMsgIds.length, 0),
        refusedFirstCopiesByReason: countByReason(refused.filter(({ number }) => number === 1)),
        refusedLaterCopiesByReason: countByReason(refused.filter(({ number }) => number > 1)),
        replacedCopies: {
            first: replaced.filter(({ number }) => number === 1).length,
            later: replaced.filter(({ number }) => number > 1).length,
            hadLeft: replaced.filter(({ hadLeft }) => hadLeft).length
        },
        givenUpCopies: withdrawn.length - replaced.length,
        movedEnds: movedEnds.length,
        mostMovedByMs: movedEnds.reduce((most, { byMs }) => Math.max(most, byMs), 0)
    };
}

function countByReason(copies: readonly { readonly reason: string; }[]): Readonly<Record<string, number>> {
    return Object.fromEntries(
        [...Map.groupBy(copies, ({ reason }) => reason)].map(([reason, all]) => [reason, all.length])
    );
}
