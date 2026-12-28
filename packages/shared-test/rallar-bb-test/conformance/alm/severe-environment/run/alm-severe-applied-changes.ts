import type { AlmLaneNetworkRelayTraffic } from '../../lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import type { AlmSevereImpairmentRun } from '../alm-severe-impairment-run.ts';
import type { AlmSevereTimeSpan } from '../measures/alm-severe-run-record.ts';

/** The changes of one bad period, from the one that began it to the one that ended it. */
export type AlmSevereAppliedChanges = readonly AlmSevereImpairmentRun.AppliedChange[];

/** From the first relay's first change to the last relay's last. */
export function toAlmSevereImpairedSpan(applied: AlmSevereAppliedChanges): AlmSevereTimeSpan {
    return {
        startsAtEpochMs: Math.min(...Object.values(applied[0].changedAtEpochMs)),
        endsAtEpochMs: Math.max(...Object.values(applied[applied.length - 1].changedAtEpochMs))
    };
}

/** From the first relay's stall to the last relay's change after it, which no stall is without. */
export function toAlmSevereStalls(applied: AlmSevereAppliedChanges): readonly AlmSevereTimeSpan[] {
    return applied.flatMap(({ change, changedAtEpochMs }, index) =>
        change.kind === 'stall'
            ? [{
                startsAtEpochMs: Math.min(changedAtEpochMs.stream, changedAtEpochMs.datagram),
                endsAtEpochMs: Math.max(...Object.values(applied[index + 1].changedAtEpochMs))
            }]
            : []
    );
}

/** One entry per stretch the relays counted by itself: a stall does not start the counts again. */
export function toAlmSevereImpairedTraffic(applied: AlmSevereAppliedChanges): readonly AlmLaneNetworkRelayTraffic[] {
    return applied.slice(1)
        .filter(({ change }) => change.kind !== 'stall')
        .map(({ trafficBefore }) => trafficBefore);
}
