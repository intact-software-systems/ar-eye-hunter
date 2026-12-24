import type { RallarRtcTopologyServiceOptions } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { describe, expect, it } from 'vitest';

import {
    computeRtcTopologyFixturePlan,
    createRtcTopologyFixtureGroup,
    createRtcTopologyFixtureReportedRttMeasurements,
    isConnectedRtcTopologyFixtureLayout,
    RTC_TOPOLOGY_STAR_OPTIONS,
    RTC_TOPOLOGY_TREE_OPTIONS
} from './rtc-topology-planning-fixtures.ts';

const TWO_LINK_TREE_OPTIONS: RallarRtcTopologyServiceOptions = { ...RTC_TOPOLOGY_TREE_OPTIONS, degreeLimit: 2 };
const THREE_LINK_TREE_OPTIONS: RallarRtcTopologyServiceOptions = { ...RTC_TOPOLOGY_TREE_OPTIONS, degreeLimit: 3 };
const TWO_LINK_STAR_OPTIONS: RallarRtcTopologyServiceOptions = { ...RTC_TOPOLOGY_STAR_OPTIONS, degreeLimit: 2 };

/** With each seed, the tree built from the reported pairs alone runs out of free links before it reaches everyone. */
describe('a tree the reported RTT pairs cannot complete', () => {
    it.each([
        { room: 'tree', options: TWO_LINK_TREE_OPTIONS, size: 7, seed: 11 },
        { room: 'tree', options: TWO_LINK_TREE_OPTIONS, size: 8, seed: 27 },
        { room: 'tree', options: TWO_LINK_TREE_OPTIONS, size: 9, seed: 6 },
        { room: 'tree', options: THREE_LINK_TREE_OPTIONS, size: 24, seed: 509 },
        { room: 'star', options: TWO_LINK_STAR_OPTIONS, size: 9, seed: 6 }
    ])('still reaches all $size members of a new $room room (seed $seed)', ({ options, size, seed }) => {
        const group = createRtcTopologyFixtureGroup(size);

        const { snapshot, planningObservation } = computeRtcTopologyFixturePlan({
            options,
            group,
            previous: undefined,
            rttMeasurements: createReportedRtts(group, seed)
        });

        // Two graphs: the seed still leaves the first tree unfinished, so the case tests what it says.
        expect(planningObservation.weightedRoomGraphBuildCount).toBe(2);
        expect(snapshot.topology).toBe('tree');
        expect(snapshot.activeSessionIds).toHaveLength(size);
        expect(isConnectedRtcTopologyFixtureLayout(snapshot)).toBe(true);
    });

    it('still reaches every member when a running room loses links to a lowered limit', () => {
        const group = createRtcTopologyFixtureGroup(9);
        const { snapshot: previous } = computeRtcTopologyFixturePlan({
            options: RTC_TOPOLOGY_TREE_OPTIONS,
            group,
            previous: undefined
        });

        const { snapshot } = computeRtcTopologyFixturePlan({
            options: TWO_LINK_TREE_OPTIONS,
            group,
            previous,
            rttMeasurements: createReportedRtts(group, 6)
        });

        expect(isConnectedRtcTopologyFixtureLayout(snapshot)).toBe(true);
    });
});

/** The pairs the members' browsers report, each with a repeatable pseudo-random RTT of 5 to 299 ms. */
function createReportedRtts(group: GroupSnapshot, seed: number): readonly RttMeasurementInfo[] {
    let state = seed;
    return createRtcTopologyFixtureReportedRttMeasurements({
        group,
        nextHopsBySessionId: {},
        rttReportingDegreeLimit: 5
    }).map((measurement) => {
        state = (state * 48_271) % 2_147_483_647;
        return { ...measurement, rttMs: 5 + Math.floor((state / 2_147_483_647) * 295) };
    });
}
