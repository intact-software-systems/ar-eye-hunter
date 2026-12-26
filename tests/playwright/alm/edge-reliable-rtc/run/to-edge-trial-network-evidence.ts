import type { AlmLaneNetworkRelayTraffic } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import type { AlmSevereConditionName } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import type { AlmSevereTimeSpan } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/alm-severe-run-record.ts';
import {
    toAlmSevereImpairedTraffic,
    toAlmSevereStalls,
    type AlmSevereAppliedChanges
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-applied-changes.ts';
import {
    toAlmSeverePhaseTraffic,
    validateAlmSevereRunTraffic
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-phase-traffic.ts';

/** What the relays carried from one start of the impairment to the next, the stall between them included. */
export interface EdgeTrialRelayStretch {
    readonly datagramsOffered: number;
    readonly datagramsLost: number;
    readonly datagramsStallDropped: number;
    readonly streamBytesReleased: number;
}

export interface EdgeTrialNetworkEvidence {
    readonly condition: AlmSevereConditionName;
    /** Each period in which both relays passed nothing. */
    readonly stalls: readonly AlmSevereTimeSpan[];
    readonly stretches: readonly EdgeTrialRelayStretch[];
    /** Every reason to think that some traffic went beside the relays; empty for a run that counts. */
    readonly bypassIssues: readonly string[];
}

interface ToEdgeTrialNetworkEvidenceInput {
    readonly condition: AlmSevereConditionName;
    readonly applied: AlmSevereAppliedChanges;
    /** Read before the condition ended: since the last change, or since the relays opened when there was none. */
    readonly lastTraffic: AlmLaneNetworkRelayTraffic;
}

export function toEdgeTrialNetworkEvidence(
    { condition, applied, lastTraffic }: ToEdgeTrialNetworkEvidenceInput
): EdgeTrialNetworkEvidence {
    // The good condition makes no change, so all the relays carried is its one stretch.
    const stretches = applied.length === 0 ? [lastTraffic] : toAlmSevereImpairedTraffic(applied);
    return {
        condition,
        stalls: toAlmSevereStalls(applied),
        stretches: stretches.map(toRelayStretch),
        // Over the whole run: each change starts the counts again, and the last one may come just before the end.
        bypassIssues: validateAlmSevereRunTraffic({
            phases: [toAlmSeverePhaseTraffic('bad', stretches)],
            atEnd: lastTraffic,
            carrier: 'rtc'
        })
    };
}

function toRelayStretch({ datagram, stream }: AlmLaneNetworkRelayTraffic): EdgeTrialRelayStretch {
    return {
        datagramsOffered: datagram.total.offered.units,
        datagramsLost: datagram.total.lost.units,
        datagramsStallDropped: datagram.stallDropped.units,
        streamBytesReleased: stream.total.released.bytes
    };
}
