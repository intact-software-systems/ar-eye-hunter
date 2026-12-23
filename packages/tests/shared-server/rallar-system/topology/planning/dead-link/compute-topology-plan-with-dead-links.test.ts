import { describe, expect, it } from 'vitest';

import type { RtcDeadLinkReport } from '@shared-server/rallar-system/topology/planning/dead-link/rtc-dead-link-report.ts';
import type { GroupTopologyConfigPatch } from '@shared/api/graph-topology-management-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import {
    computeRtcTopologyHopEccentricity,
    createRtcTopologyMemberIds,
    toRtcTopologyGroupWithDirector
} from '../../rtc-topology-test-fixtures.ts';
import {
    createRtcTopologyFixtureReportedRttMeasurements,
    createRtcTopologyFixtureRttMeasurements
} from '../rtc-topology-planning-fixtures.ts';
import {
    computeDeadLinkFixturePlan,
    createDeadLinkFixtureReport,
    createDeadLinkFixtureRoom,
    readLayoutFaults,
    readNextHops,
    toRoomWithSharedPrincipal
} from './dead-link-planning-fixtures.ts';

const TREE: GroupTopologyConfigPatch = { topologyKind: 'tree' };
const TWO_LINK_TREE: GroupTopologyConfigPatch = { topologyKind: 'tree', degreeLimit: 2, meshParamK: 1 };
const MESH: GroupTopologyConfigPatch = { topologyKind: 'mesh' };
const STAR: GroupTopologyConfigPatch = { topologyKind: 'star' };

describe('a reported player in the topology plan', () => {
    it.each([
        { kind: 'star', memberCount: 4 },
        { kind: 'tree', memberCount: 15 },
        { kind: 'mesh', memberCount: 30 }
    ])('receives through one player that did not report it and passes nothing on: $kind of $memberCount', ({ kind, memberCount }) => {
        const group = createDeadLinkFixtureRoom(memberCount);
        const formed = formRoom(group);
        const relay = findRelay(formed);
        const [reporter] = readNextHops(formed, relay) as [string];

        const planned = computeDeadLinkFixturePlan({
            group,
            previous: formed,
            reports: [createDeadLinkFixtureReport(reporter, relay)]
        });

        expect(planned.snapshot.topology).toBe(kind);
        expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
        expect(readNextHops(planned.snapshot, relay)).toHaveLength(1);
        expect(readNextHops(planned.snapshot, relay)).not.toContain(reporter);
        expect(planned.derivation).toEqual({ method: 'incremental' });
        expect(planned.heldReshapeReasons).toEqual([]);
        expect(planned.snapshot.version).toBe(formed.version + 1);
    });

    it('keeps the neighbour of another user, not another tab of the reporter', () => {
        // peer-2 reports peer-1; peer-3 is another tab of peer-2's user and peer-4 is someone else.
        const group = toRoomWithSharedPrincipal(createDeadLinkFixtureRoom(6), 'peer-3', 'peer-2');
        const previous = withLinks(formRoom(group), [
            ['peer-1', 'peer-2'],
            ['peer-1', 'peer-3'],
            ['peer-1', 'peer-4'],
            ['peer-4', 'peer-5'],
            ['peer-5', 'peer-6']
        ]);

        const planned = computeDeadLinkFixturePlan({ group, previous, reports: [createDeadLinkFixtureReport('peer-2', 'peer-1')] });

        expect(readNextHops(planned.snapshot, 'peer-1')).toEqual(['peer-4']);
    });

    it('hangs on another player with a free place when its neighbours have none, or only the reporter was one', () => {
        const group = createDeadLinkFixtureRoom(4);
        const path = withLinks(formRoom(group, TREE), [['peer-1', 'peer-2'], ['peer-2', 'peer-3'], ['peer-3', 'peer-4']]);

        // Two links at most: the repair joins peer-1 to peer-3, which is then full, and peer-1 is the reporter.
        const crowded = computeDeadLinkFixturePlan({
            group,
            previous: path,
            config: TWO_LINK_TREE,
            reports: [createDeadLinkFixtureReport('peer-1', 'peer-2')]
        });
        // peer-4 is a leaf, and its only neighbour reported it.
        const leaf = computeDeadLinkFixturePlan({
            group,
            previous: path,
            config: TREE,
            reports: [createDeadLinkFixtureReport('peer-3', 'peer-4')]
        });

        expect(readNextHops(crowded.snapshot, 'peer-2')).toEqual(['peer-4']);
        expect(readLayoutFaults(crowded.snapshot, group)).toEqual([]);
        expect(readNextHops(leaf.snapshot, 'peer-4')).toHaveLength(1);
        expect(readNextHops(leaf.snapshot, 'peer-4')).not.toContain('peer-3');
    });

    it('plans the same layout for every order of reports, sessions and measurements', () => {
        const group = createDeadLinkFixtureRoom(15);
        const previous = formRoom(group);
        const rttMeasurements = createRtcTopologyFixtureReportedRttMeasurements({
            group,
            nextHopsBySessionId: previous.nextHopsBySessionId,
            rttReportingDegreeLimit: 5
        });
        const reports = [
            createDeadLinkFixtureReport('peer-9', 'peer-2', 300),
            createDeadLinkFixtureReport('peer-9', 'peer-1', 100),
            createDeadLinkFixtureReport('peer-3', 'peer-4', 200)
        ];

        const planned = computeDeadLinkFixturePlan({ group, previous, reports, rttMeasurements });
        const reversed = computeDeadLinkFixturePlan({
            group: { ...group, activeSessions: [...group.activeSessions].reverse() },
            previous,
            reports: [...reports].reverse(),
            rttMeasurements: [...rttMeasurements].reverse()
        });

        expect(JSON.stringify(reversed)).toBe(JSON.stringify(planned));
    });
});

describe('a room without a place for every reported player', () => {
    it('gives a player its role back when only its reporter is left, so the layout is the one without reports', () => {
        const group = createDeadLinkFixtureRoom(2);
        const previous = formRoom(group);

        const planned = computeDeadLinkFixturePlan({
            group,
            previous,
            reports: [createDeadLinkFixtureReport('peer-1', 'peer-2')]
        });

        expect(planned.changed).toBe(false);
        expect(planned.snapshot).toBe(previous);
    });

    it.each([
        { order: 'the older report', peer2AcceptedAt: 200, peer3AcceptedAt: 100, restored: 'peer-3', receiver: 'peer-2' },
        { order: 'the lower session id of two equally old reports', peer2AcceptedAt: 100, peer3AcceptedAt: 100, restored: 'peer-2', receiver: 'peer-3' }
    ])('gives the role back by $order first', ({ peer2AcceptedAt, peer3AcceptedAt, restored, receiver }) => {
        const group = createDeadLinkFixtureRoom(3);

        const planned = computeDeadLinkFixturePlan({
            group,
            previous: formRoom(group),
            reports: [
                createDeadLinkFixtureReport('peer-1', 'peer-2', peer2AcceptedAt),
                createDeadLinkFixtureReport('peer-1', 'peer-3', peer3AcceptedAt)
            ]
        });

        expect(readNextHops(planned.snapshot, restored)).toEqual(['peer-1', receiver].sort());
        expect(readNextHops(planned.snapshot, receiver)).toEqual([restored]);
    });

    it('stays a valid layout of everyone when every player is reported by every other', () => {
        for (const config of [{}, TREE, MESH, TWO_LINK_TREE, { ...MESH, degreeLimit: 3 }]) {
            for (const memberCount of [2, 3, 5, 8, 15, 30]) {
                const group = createDeadLinkFixtureRoom(memberCount);
                const sessionIds = createRtcTopologyMemberIds(memberCount);
                const reports = sessionIds.flatMap((reporter) =>
                    sessionIds.filter((reported) => reported !== reporter).map((reported) => createDeadLinkFixtureReport(reporter, reported))
                );

                const planned = computeDeadLinkFixturePlan({ group, previous: formRoom(group, config), config, reports });

                expect(readLayoutFaults(planned.snapshot, group), `${JSON.stringify(config)} of ${memberCount}`).toEqual([]);
            }
        }
    });
});

describe('the kind and the leader of a room with a reported player', () => {
    it.each([
        { memberCount: 5, kind: 'tree' },
        { memberCount: 16, kind: 'mesh' }
    ])('a room of $memberCount stays a $kind, also when the layout is made for the first time', ({ memberCount, kind }) => {
        const group = createDeadLinkFixtureRoom(memberCount);
        const reports = [createDeadLinkFixtureReport('peer-1', 'peer-2')];

        for (const previous of [formRoom(group), undefined]) {
            const planned = computeDeadLinkFixturePlan({ group, previous, reports });
            expect(planned.snapshot.topology).toBe(kind);
            expect(readNextHops(planned.snapshot, 'peer-2')).toHaveLength(1);
        }
    });

    it('players that join are placed near a reported leader, as near an unreported one', () => {
        const formed = toRtcTopologyGroupWithDirector(createDeadLinkFixtureRoom(6), 'peer-1');
        const grown = toRtcTopologyGroupWithDirector(createDeadLinkFixtureRoom(24), 'peer-1');
        const previous = formRoom(formed, TREE);
        const [reporter] = readNextHops(previous, 'peer-1') as [string];
        const reports = [createDeadLinkFixtureReport(reporter, 'peer-1')];

        const reported = computeDeadLinkFixturePlan({ group: formed, previous, config: TREE, reports });
        const joined = computeDeadLinkFixturePlan({ group: grown, previous: reported.snapshot, config: TREE, reports });
        const unreported = computeDeadLinkFixturePlan({ group: grown, previous, config: TREE, reports: [] });

        expect(readNextHops(joined.snapshot, 'peer-1')).toHaveLength(1);
        expect(readLayoutFaults(joined.snapshot, grown)).toEqual([]);
        expect(computeRtcTopologyHopEccentricity(joined.snapshot.nextHopsBySessionId, 'peer-1'))
            .toBeLessThanOrEqual(computeRtcTopologyHopEccentricity(unreported.snapshot.nextHopsBySessionId, 'peer-1') + 1);
    });
});

describe('an unchanged set of reports', () => {
    const rooms = [
        { room: 'star of 4', memberCount: 4, config: STAR },
        { room: 'tree of 8', memberCount: 8, config: TREE },
        { room: 'tree of 15', memberCount: 15, config: TREE },
        { room: 'tree of 15 with two links each', memberCount: 15, config: TWO_LINK_TREE },
        { room: 'mesh of 15', memberCount: 15, config: MESH },
        { room: 'mesh of 30', memberCount: 30, config: MESH }
    ];

    it.each(rooms)('keeps the layout, led or not, with the reshape gate open or closed: $room', ({ memberCount, config }) => {
        const leaderless = createDeadLinkFixtureRoom(memberCount);
        for (const group of [leaderless, toRtcTopologyGroupWithDirector(leaderless, 'peer-1')]) {
            const formed = formRoom(group, config);
            for (const reported of formed.activeSessionIds) {
                const [reporter] = readNextHops(formed, reported) as [string];
                const reports = [createDeadLinkFixtureReport(reporter, reported)];
                const first = computeDeadLinkFixturePlan({ group, previous: formed, config, reports });
                for (const reshape of [{ reshape: 'allowed', wantedReasons: [] }, { reshape: 'held' }] as const) {
                    const again = computeDeadLinkFixturePlan({ group, previous: first.snapshot, config, reports, reshape });
                    expect(again.changed, `${reported} reported`).toBe(false);
                    expect(again.snapshot).toBe(first.snapshot);
                    expect(again.heldReshapeReasons).toEqual([]);
                }
            }
        }
    });

    it.each(
        [
            { room: 'tree of 5', memberCount: 5, config: TWO_LINK_TREE, links: [['peer-1', 'peer-4'], ['peer-3', 'peer-5']] },
            { room: 'mesh of 6', memberCount: 6, config: { ...MESH, degreeLimit: 3 }, links: [['peer-5', 'peer-6'], ['peer-1', 'peer-2']] }
        ] as const
    )('keeps the layout in which a player got its role back: $room', ({ memberCount, config, links }) => {
        const group = createDeadLinkFixtureRoom(memberCount);
        const reports = links.map(([reporter, reported], index) => createDeadLinkFixtureReport(reporter, reported, index));

        const first = computeDeadLinkFixturePlan({ group, previous: formRoom(group, config), config, reports });
        const again = computeDeadLinkFixturePlan({ group, previous: first.snapshot, config, reports });

        expect(readLayoutFaults(first.snapshot, group)).toEqual([]);
        expect(again.snapshot).toBe(first.snapshot);
    });

    it.each([{ config: TREE }, { config: MESH }])('leaves the layout in place when a report ends: $config.topologyKind', ({ config }) => {
        const group = createDeadLinkFixtureRoom(15);
        const reports = [createDeadLinkFixtureReport('peer-1', 'peer-2', 100), createDeadLinkFixtureReport('peer-1', 'peer-3', 200)];
        const reported = computeDeadLinkFixturePlan({ group, previous: formRoom(group, config), config, reports }).snapshot;

        const oneEnded = computeDeadLinkFixturePlan({ group, previous: reported, config, reports: reports.slice(1) });
        const allEnded = computeDeadLinkFixturePlan({ group, previous: reported, config, reports: [] });

        expect(oneEnded.snapshot).toBe(reported);
        expect(allEnded.snapshot).toBe(reported);
    });

    it('is ignored for a player the plan does not name', () => {
        const group = createDeadLinkFixtureRoom(8);
        const previous = formRoom(group);

        expect(computeDeadLinkFixturePlan({ group, previous, reports: [createDeadLinkFixtureReport('peer-1', 'gone')] }))
            .toEqual(computeDeadLinkFixturePlan({ group, previous, reports: [] }));
    });
});

describe('every way a room is planned', () => {
    it.each(
        [
            { plan: 'a membership change', intent: 'membership-delta', measured: false, reshape: { reshape: 'allowed', wantedReasons: [] } },
            { plan: 'an RTT refresh', intent: 'full-rebuild', measured: true, reshape: { reshape: 'allowed', wantedReasons: [] } },
            { plan: 'a rebuild without measurements', intent: 'full-rebuild', measured: false, reshape: { reshape: 'allowed', wantedReasons: [] } },
            { plan: 'a closed reshape gate', intent: 'membership-delta', measured: true, reshape: { reshape: 'held' } }
        ] as const
    )('leaves the reported player one link, and again when nothing changed: $plan', ({ intent, measured, reshape }) => {
        for (const config of [TREE, MESH]) {
            const group = createDeadLinkFixtureRoom(15);
            const previous = formRoom(group, config);
            const relay = findRelay(previous);
            const [reporter] = readNextHops(previous, relay) as [string];

            const planning = {
                group,
                config,
                intent,
                reshape,
                // The reported player is the nearest of all: a plan that weighed it as a relay would use it.
                rttMeasurements: measured
                    ? createRtcTopologyFixtureRttMeasurements(createRtcTopologyMemberIds(15), (from, to) => from === relay || to === relay ? 1 : 100)
                    : [],
                reports: [createDeadLinkFixtureReport(reporter, relay)]
            };
            const planned = computeDeadLinkFixturePlan({ ...planning, previous });

            expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
            expect(readNextHops(planned.snapshot, relay)).toHaveLength(1);
            expect(readNextHops(planned.snapshot, relay)).not.toContain(reporter);
            expect(computeDeadLinkFixturePlan({ ...planning, previous: planned.snapshot }).changed).toBe(false);
        }
    });
});

describe('one lying player with three reports in force', () => {
    const LIAR = 'peer-1';
    const LIES_IN_FORCE = 3;

    it.each([
        { kind: 'default', config: {}, memberCounts: [3, 5, 8, 15, 30] },
        { kind: 'tree', config: TREE, memberCounts: [3, 5, 8, 15, 30] },
        { kind: 'mesh', config: MESH, memberCounts: [3, 5, 8, 15, 30] },
        { kind: 'star', config: STAR, memberCounts: [3, 5] }
    ])('takes the role from three at most and leaves nobody out, however long it lies: $kind', ({ config, memberCounts }) => {
        for (const memberCount of memberCounts) {
            const group = createDeadLinkFixtureRoom(memberCount);
            let previous = formRoom(group, config);
            let lies: readonly RtcDeadLinkReport[] = [];
            // It reports every neighbour it is given, one after another, for more rounds than the room has players.
            for (let round = 0; round < memberCount + 5; round += 1) {
                lies = toNextLies(previous, lies, round);
                const planned = computeDeadLinkFixturePlan({ group, previous, config, reports: lies });
                const room = `${memberCount} players, round ${round}`;

                expect(readLayoutFaults(planned.snapshot, group), room).toEqual([]);
                expect(countLostRoles(planned.snapshot, group, lies), room).toBeLessThanOrEqual(LIES_IN_FORCE);
                previous = planned.snapshot;
            }
            expect(lies.length).toBe(Math.min(LIES_IN_FORCE, memberCount - 1));
        }
    });

    function toNextLies(
        layout: RallarOverlayTopologySnapshot,
        lies: readonly RtcDeadLinkReport[],
        round: number
    ): readonly RtcDeadLinkReport[] {
        const reported = new Set(lies.map((lie) => lie.reportedSessionId));
        const next = readNextHops(layout, LIAR).find((neighbour) => !reported.has(neighbour)) ??
            layout.activeSessionIds.find((sessionId) => sessionId !== LIAR && !reported.has(sessionId));
        return next === undefined
            ? lies
            : [...lies, createDeadLinkFixtureReport(LIAR, next, round)].slice(-LIES_IN_FORCE);
    }

    /** Players that cannot pass a message on though nobody reported them would be cut off by the lies: they count too. */
    function countLostRoles(
        layout: RallarOverlayTopologySnapshot,
        group: GroupSnapshot,
        lies: readonly RtcDeadLinkReport[]
    ): number {
        const reported = new Set(lies.map((lie) => lie.reportedSessionId));
        const honest = group.activeSessions.map((session) => session.sessionId).filter((sessionId) => !reported.has(sessionId));
        const reached = new Set(honest.slice(0, 1));
        for (const sessionId of reached) {
            readNextHops(layout, sessionId).filter((neighbour) => !reported.has(neighbour)).forEach((neighbour) => reached.add(neighbour));
        }
        const cutOff = honest.filter((sessionId) => !reached.has(sessionId)).length;
        return cutOff + [...reported].filter((sessionId) => readNextHops(layout, sessionId).length === 1).length;
    }
});

function formRoom(group: GroupSnapshot, config?: GroupTopologyConfigPatch): RallarOverlayTopologySnapshot {
    return computeDeadLinkFixturePlan({ group, previous: undefined, reports: [], config }).snapshot;
}

/** The first player that passes messages on. */
function findRelay(snapshot: RallarOverlayTopologySnapshot): string {
    const relay = snapshot.activeSessionIds.find((sessionId) => readNextHops(snapshot, sessionId).length > 1);
    if (relay === undefined) {
        throw new Error('The formed layout has no player that passes messages on');
    }
    return relay;
}

function withLinks(
    snapshot: RallarOverlayTopologySnapshot,
    links: readonly (readonly [string, string])[]
): RallarOverlayTopologySnapshot {
    const toNeighbours = (sessionId: string): readonly string[] =>
        links.filter((link) => link.includes(sessionId)).map(([from, to]) => from === sessionId ? to : from).sort();
    return {
        ...snapshot,
        nextHopsBySessionId: Object.fromEntries(snapshot.activeSessionIds.map((sessionId) => [sessionId, toNeighbours(sessionId)]))
    };
}
