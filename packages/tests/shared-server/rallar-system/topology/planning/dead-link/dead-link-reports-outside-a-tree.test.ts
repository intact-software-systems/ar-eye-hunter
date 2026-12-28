import { describe, expect, it } from 'vitest';

import type { GroupTopologyConfigPatch } from '@shared/api/graph-topology-management-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { createRtcTopologyGroupSnapshot, createRtcTopologyMemberIds } from '../../rtc-topology-test-fixtures.ts';
import {
    computeDeadLinkFixturePlan,
    createDeadLinkFixtureReport,
    createDeadLinkFixtureRoom,
    readLayoutFaults,
    readNextHops
} from './dead-link-planning-fixtures.ts';

const MESH_ROOM_SIZE = 16;
const TREE_ROOM_SIZE = 11;

describe('a dead-link report in a room whose kind follows its size', () => {
    it('changes nothing while the layout is a mesh, and nothing when it ends there', () => {
        const group = createDeadLinkFixtureRoom(MESH_ROOM_SIZE);
        const formed = formRoom(group);
        expect(formed.topology).toBe('mesh');
        for (const [from, to] of readLinks(formed)) {
            const reports = [createDeadLinkFixtureReport(from, to), createDeadLinkFixtureReport(to, from, 1_001)];
            expect(computeDeadLinkFixturePlan({ group, previous: formed, reports }).snapshot).toBe(formed);
            expect(computeDeadLinkFixturePlan({ group, previous: formed, reports: [], returning: [from, to] }).snapshot).toBe(formed);
        }
    });

    it('changes nothing while the layout is a star, nor when it ends there, and is followed by the tree that the room grows to', () => {
        const group = createDeadLinkFixtureRoom(4);
        const formed = formRoom(group);
        expect(formed.topology).toBe('star');
        const large = createDeadLinkFixtureRoom(8);
        for (const [from, to] of readLinks(formed)) {
            const reports = [createDeadLinkFixtureReport(from, to), createDeadLinkFixtureReport(to, from, 1_001)];
            expect(computeDeadLinkFixturePlan({ group, previous: formed, reports }).snapshot).toBe(formed);
            expect(computeDeadLinkFixturePlan({ group, previous: formed, reports: [], returning: [from, to] }).snapshot).toBe(formed);

            const grown = computeDeadLinkFixturePlan({ group: large, previous: formed, reports }).snapshot;

            expect(grown.topology).toBe('tree');
            expect(readLayoutFaults(grown, large)).toEqual([]);
            expect(readNextHops(grown, from)).not.toContain(to);
        }
    });

    it('is followed by the first tree, when the room shrinks while the report counts', () => {
        const formed = formRoom(createDeadLinkFixtureRoom(MESH_ROOM_SIZE));
        const group = createRtcTopologyGroupSnapshot('dead-link-group', createRtcTopologyMemberIds(TREE_ROOM_SIZE));
        let usedWithoutReport = 0;
        for (const [from, to] of readLinks(formed).filter((link) => link.every((sessionId) => isIn(group, sessionId)))) {
            const without = computeDeadLinkFixturePlan({ group, previous: formed, reports: [] }).snapshot;
            usedWithoutReport += readNextHops(without, from).includes(to) ? 1 : 0;

            const reports = [createDeadLinkFixtureReport(from, to), createDeadLinkFixtureReport(to, from, 1_001)];
            const shrunk = computeDeadLinkFixturePlan({ group, previous: formed, reports }).snapshot;

            expect(shrunk.topology).toBe('tree');
            expect(readLayoutFaults(shrunk, group)).toEqual([]);
            expect(readNextHops(shrunk, from)).not.toContain(to);
        }
        expect(usedWithoutReport).toBeGreaterThan(0);
    });

    it('is followed by no mesh, where only the part of the room without the reported player keeps the mesh while the kind is held', () => {
        const config = { degreeLimit: 3 };
        const formed = formRoom(createDeadLinkFixtureRoom(MESH_ROOM_SIZE), config);
        const group = createRtcTopologyGroupSnapshot('dead-link-group', createRtcTopologyMemberIds(TREE_ROOM_SIZE));
        let plannedTrees = 0;
        for (const [from, to] of readLinks(formed).filter((link) => link.every((sessionId) => isIn(group, sessionId)))) {
            const room = { group, previous: formed, config, reshape: { reshape: 'held' } as const };
            const without = computeDeadLinkFixturePlan({ ...room, reports: [] }).snapshot;

            const planned = computeDeadLinkFixturePlan({ ...room, reports: [createDeadLinkFixtureReport(from, to)] }).snapshot;

            expect(planned.topology).toBe(without.topology);
            plannedTrees += planned.topology === 'tree' ? 1 : 0;
        }
        expect(plannedTrees).toBeGreaterThan(0);
    });

    it('ends when the room grows to a mesh: the reported player gets links as every other, and the end changes nothing', () => {
        const small = createDeadLinkFixtureRoom(MESH_ROOM_SIZE - 1);
        const tree = formRoom(small);
        const large = createDeadLinkFixtureRoom(MESH_ROOM_SIZE);
        for (const [from, to] of readLinks(tree)) {
            const reports = [createDeadLinkFixtureReport(from, to)];
            const reported = computeDeadLinkFixturePlan({ group: small, previous: tree, reports }).snapshot;
            expect(readNextHops(reported, to)).toHaveLength(1);

            const grown = computeDeadLinkFixturePlan({ group: large, previous: reported, reports }).snapshot;
            const ended = computeDeadLinkFixturePlan({ group: large, previous: grown, reports: [], returning: [to] }).snapshot;

            expect(grown.topology).toBe('mesh');
            expect(readLayoutFaults(grown, large)).toEqual([]);
            expect(readNextHops(grown, to).length).toBeGreaterThan(1);
            expect(ended).toBe(grown);
        }
    });
});

function formRoom(group: GroupSnapshot, config: GroupTopologyConfigPatch = {}): RallarOverlayTopologySnapshot {
    return computeDeadLinkFixturePlan({ group, previous: undefined, config, reports: [] }).snapshot;
}

function readLinks(layout: RallarOverlayTopologySnapshot): readonly (readonly [string, string])[] {
    return layout.activeSessionIds.flatMap((from) => readNextHops(layout, from).map((to) => [from, to] as const));
}

function isIn(group: GroupSnapshot, sessionId: string): boolean {
    return group.activeSessions.some((session) => session.sessionId === sessionId);
}
