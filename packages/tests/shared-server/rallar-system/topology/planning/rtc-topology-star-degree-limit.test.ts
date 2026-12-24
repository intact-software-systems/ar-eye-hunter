import { decodeRtcTopologySnapshot } from '@shared-server/rallar-system/topology/persistence/decode-rtc-topology-snapshot.ts';
import type { RallarRtcTopologyServiceOptions } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { describe, expect, it } from 'vitest';

import {
    computeRtcTopologyFixturePlan,
    createRtcTopologyFixtureGroup,
    createRtcTopologyFixtureRttMeasurements,
    RTC_TOPOLOGY_MESH_OPTIONS,
    RTC_TOPOLOGY_STAR_OPTIONS
} from './rtc-topology-planning-fixtures.ts';

const AUTO_OPTIONS: RallarRtcTopologyServiceOptions = {
    topologyKind: 'auto',
    degreeLimit: 5,
    treeMinSize: 5,
    meshMinSize: 16,
    meshParamK: 2
};
const AUTO_LATE_TREE_OPTIONS: RallarRtcTopologyServiceOptions = { ...AUTO_OPTIONS, treeMinSize: 8 };
const AUTO_TWO_LINK_OPTIONS: RallarRtcTopologyServiceOptions = { ...AUTO_OPTIONS, degreeLimit: 2, meshParamK: 1 };

describe('a star and the degree limit', () => {
    it.each([
        { room: 'a star room', options: RTC_TOPOLOGY_STAR_OPTIONS, size: 6, kind: 'star' },
        { room: 'a star room', options: RTC_TOPOLOGY_STAR_OPTIONS, size: 7, kind: 'tree' },
        { room: 'a star room', options: RTC_TOPOLOGY_STAR_OPTIONS, size: 16, kind: 'mesh' },
        { room: 'an auto room with trees from 8', options: AUTO_LATE_TREE_OPTIONS, size: 6, kind: 'star' },
        { room: 'an auto room with trees from 8', options: AUTO_LATE_TREE_OPTIONS, size: 7, kind: 'tree' },
        { room: 'an auto room with two links', options: AUTO_TWO_LINK_OPTIONS, size: 3, kind: 'star' },
        { room: 'an auto room with two links', options: AUTO_TWO_LINK_OPTIONS, size: 4, kind: 'tree' }
    ])('plans $room of $size as a $kind the server can store', ({ options, size, kind }) => {
        const { snapshot } = planRoom(options, size);

        expect(snapshot.topology).toBe(kind);
        expectStorable(snapshot, size);
    });

    it('gives a growing star room a layout for every member, and its star back when it shrinks', () => {
        const star = planRoom(RTC_TOPOLOGY_STAR_OPTIONS, 6).snapshot;

        const grown = planRoom(RTC_TOPOLOGY_STAR_OPTIONS, 7, star).snapshot;
        const shrunk = planRoom(RTC_TOPOLOGY_STAR_OPTIONS, 6, grown).snapshot;

        expect([grown.topology, shrunk.topology]).toEqual(['tree', 'star']);
        expectStorable(grown, 7);
        expectStorable(shrunk, 6);
    });

    it('gives a star room its star back at once, also while the reshape gate is held', () => {
        const tree = planRoom(RTC_TOPOLOGY_STAR_OPTIONS, 7).snapshot;
        const shrunk = computeRtcTopologyFixturePlan({
            options: RTC_TOPOLOGY_STAR_OPTIONS,
            group: createRtcTopologyFixtureGroup(6),
            previous: tree,
            reshape: { reshape: 'held' }
        });

        expect(shrunk.snapshot.topology).toBe('star');
        expect(shrunk.heldReshapeReasons).toEqual([]);
    });

    it('plans a star room past the limit from RTT measurements too', () => {
        const group = createRtcTopologyFixtureGroup(8);
        const { snapshot } = computeRtcTopologyFixturePlan({
            options: RTC_TOPOLOGY_STAR_OPTIONS,
            group,
            previous: undefined,
            rttMeasurements: createRtcTopologyFixtureRttMeasurements(
                group.activeSessions.map((session) => session.sessionId),
                () => 20
            )
        });

        expect(snapshot.topology).toBe('tree');
        expectStorable(snapshot, 8);
    });

    it('holds the kind that replaces a star while the reshape gate is held, as it holds any kind the size selects', () => {
        const mesh = planRoom(RTC_TOPOLOGY_MESH_OPTIONS, 8).snapshot;
        const held = computeRtcTopologyFixturePlan({
            options: { ...RTC_TOPOLOGY_STAR_OPTIONS, meshMinSize: 30 },
            group: createRtcTopologyFixtureGroup(8),
            previous: mesh,
            reshape: { reshape: 'held' }
        });

        expect(held.snapshot.topology).toBe('mesh');
        expect(held.heldReshapeReasons).toEqual(['kind-change']);
    });
});

function planRoom(options: RallarRtcTopologyServiceOptions, size: number, previous?: RallarOverlayTopologySnapshot) {
    return computeRtcTopologyFixturePlan({ options, group: createRtcTopologyFixtureGroup(size), previous });
}

function expectStorable(snapshot: RallarOverlayTopologySnapshot, size: number): void {
    const stored = decodeRtcTopologySnapshot(JSON.parse(JSON.stringify(snapshot)), snapshot.groupRef);
    expect(stored.activeSessionIds).toHaveLength(size);
}
