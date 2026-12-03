import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import type { PublicationWorkloadPlan } from '../compute-publication-workload-plan.ts';

/**
 * The gate on a publisher, read from its page's stage after the complete barrier: a publisher that fails it has already
 * met the subscribers there, so they still count what did arrive. The stage's counters cover the connect, which sends
 * nothing but the window's frames. Its commands carry `prefix`, the publisher's.
 *
 * Below the cadence it is the stage's `admitted`, the values its opportunities handed to a carrier: the loop's `passed`
 * is no such count, since a live send returns as soon as its value is staged or refused, so a frame the stage refused,
 * displaced or let expire still passed. At or above the cadence an opportunity hands on only the newest value, so what
 * it admits depends on the lateness of its boundaries; the gate is then the stage's `staged`, the frames it took, and
 * the frames it admitted are reported only.
 */
export function createPublicationWorkloadPublisherGate(
    plan: PublicationWorkloadPlan,
    prefix: string
): RallarBlackBoxTestCommand {
    const counters = `resultCache.${prefix}-stats.value.rallar.alm.publication.counters`;
    return plan.offer === 'below-cadence'
        ? {
            kind: 'assert',
            commandId: `${prefix}-assert-accepted-sends`,
            source: `${counters}.admitted`,
            operator: 'gte',
            expected: plan.minAcceptedSends
        }
        : {
            kind: 'assert',
            commandId: `${prefix}-assert-staged-sends`,
            source: `${counters}.staged`,
            operator: 'gte',
            expected: plan.minStagedSends
        };
}
