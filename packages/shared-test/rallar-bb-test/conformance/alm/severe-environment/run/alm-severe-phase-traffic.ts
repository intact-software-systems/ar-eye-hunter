import type {
    NetworkImpairmentLinkCounts,
    NetworkImpairmentUnitCount
} from '../../../../../network-impairment/create-network-impairment-link.ts';
import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import {
    validateAlmLaneNetworkRelayTraffic,
    type AlmLaneNetworkRelayTraffic
} from '../../lane-network-relays/validate-alm-lane-network-relay-traffic.ts';

/** What each relay carried in one phase, its links together. */
export interface AlmSeverePhaseTraffic extends SummedTraffic {
    readonly phase: 'set-up' | 'settled' | 'bad' | 'recovery' | 'tail';
}

export interface ValidateAlmSevereRunTrafficInput {
    /** Every phase of the run, from the set-up to the tail. */
    readonly phases: readonly AlmSeverePhaseTraffic[];
    /** As the relays state it at the end of the run, when they have counted since the recovery phase alone. */
    readonly atEnd: AlmLaneNetworkRelayTraffic;
    readonly carrier: AlmConformanceCarrier;
}

interface SummedTraffic {
    readonly stream: NetworkImpairmentLinkCounts;
    readonly datagram: NetworkImpairmentLinkCounts & Readonly<{ stallDropped: NetworkImpairmentUnitCount; }>;
}

/** The sum of the stretches, each of which holds what the relays carried since they last started counting. */
export function toAlmSeverePhaseTraffic(
    phase: AlmSeverePhaseTraffic['phase'],
    stretches: readonly AlmLaneNetworkRelayTraffic[]
): AlmSeverePhaseTraffic {
    return {
        phase,
        ...computeSummedTraffic(stretches.map(({ stream, datagram }) => ({
            stream: stream.total,
            datagram: { ...datagram.total, stallDropped: datagram.stallDropped }
        })))
    };
}

/** The lane's own check of its relays, over what they carried in the whole run. */
export function validateAlmSevereRunTraffic(
    { phases, atEnd, carrier }: ValidateAlmSevereRunTrafficInput
): readonly string[] {
    const { stream, datagram } = computeSummedTraffic(phases);
    return validateAlmLaneNetworkRelayTraffic({
        ...atEnd,
        stream: { ...atEnd.stream, total: stream },
        datagram: { ...atEnd.datagram, total: datagram, stallDropped: datagram.stallDropped }
    }, carrier);
}

function computeSummedTraffic(parts: readonly SummedTraffic[]): SummedTraffic {
    return {
        stream: computeSummedCounts(parts.map(({ stream }) => stream)),
        datagram: {
            ...computeSummedCounts(parts.map(({ datagram }) => datagram)),
            stallDropped: computeSummedUnits(parts.map(({ datagram }) => datagram.stallDropped))
        }
    };
}

function computeSummedCounts(counts: readonly NetworkImpairmentLinkCounts[]): NetworkImpairmentLinkCounts {
    return {
        offered: computeSummedUnits(counts.map(({ offered }) => offered)),
        released: computeSummedUnits(counts.map(({ released }) => released)),
        lost: computeSummedUnits(counts.map(({ lost }) => lost)),
        queueDropped: computeSummedUnits(counts.map(({ queueDropped }) => queueDropped))
    };
}

function computeSummedUnits(counts: readonly NetworkImpairmentUnitCount[]): NetworkImpairmentUnitCount {
    return {
        units: counts.reduce((sum, { units }) => sum + units, 0),
        bytes: counts.reduce((sum, { bytes }) => sum + bytes, 0)
    };
}
