import { describe, expect, it, vi } from 'vitest';

import type { RtcDeadLinkReport } from '@shared-server/rallar-system/topology/planning/dead-link/rtc-dead-link-report.ts';
import { RtcTopologyPlanner } from '@shared-server/rallar-system/topology/planning/rtc-topology-planner.ts';
import type { GroupTopologyConfigPatch } from '@shared/api/graph-topology-management-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { createRtcTopologyGroupSnapshot, createRtcTopologyMemberIds, toRtcTopologyGroupWithDirector } from '../../rtc-topology-test-fixtures.ts';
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

    it('keeps a working neighbour when the repair around it filled every place but the reporter\'s', () => {
        const group = createDeadLinkFixtureRoom(6);
        const config = { ...MESH, degreeLimit: 3 };
        const linksOfOthers = [
            ['peer-1', 'peer-2'],
            ['peer-1', 'peer-5'],
            ['peer-1', 'peer-6'],
            ['peer-2', 'peer-3'],
            ['peer-2', 'peer-5']
        ] as const;
        const previous = withLinks(formRoom(group, config), [
            ...linksOfOthers,
            ['peer-3', 'peer-4'],
            ['peer-4', 'peer-5'],
            ['peer-4', 'peer-6']
        ]);

        const planned = computeDeadLinkFixturePlan({ group, previous, config, reports: [createDeadLinkFixtureReport('peer-3', 'peer-4')] });

        expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
        expect(readNextHops(planned.snapshot, 'peer-4')).toHaveLength(1);
        expect(['peer-5', 'peer-6']).toContain(readNextHops(planned.snapshot, 'peer-4')[0]);
        // The place comes from a link the repair has just made, not from one that already works.
        expect(linksOfOthers.filter(([from, to]) => !readNextHops(planned.snapshot, from).includes(to))).toEqual([]);
    });

    it.each([3, 4])('is never hung on the other end of a cut link in a mesh players joined and left: %i links', (degreeLimit) => {
        const config = { ...MESH, degreeLimit };
        const random = createSeededRandom(degreeLimit);
        for (let room = 0; room < 100; room += 1) {
            const { group, snapshot } = createMeshAfterJoinsAndLeaves(random, config);
            const from = snapshot.activeSessionIds[Math.floor(random() * snapshot.activeSessionIds.length)];
            const [to] = readNextHops(snapshot, from) as [string];
            const reports = [createDeadLinkFixtureReport(from, to, 100), createDeadLinkFixtureReport(to, from, 200)];

            const first = computeDeadLinkFixturePlan({ group, previous: snapshot, config, reports: reports.slice(0, 1) }).snapshot;
            const second = computeDeadLinkFixturePlan({ group, previous: first, config, reports }).snapshot;

            for (const planned of [first, second]) {
                expect(readLayoutFaults(planned, group), `room ${room}`).toEqual([]);
                expect(readNextHops(planned, from), `room ${room}`).not.toContain(to);
            }
        }
    });

    it('takes a free place before a link of the others is ended for it', () => {
        // peer-4 to peer-7 are full, each with a link the others can spare; peer-8 and peer-9 have free places.
        const group = createDeadLinkFixtureRoom(9);
        const config = { ...MESH, degreeLimit: 3 };
        const previous = withLinks(formRoom(group, config), [
            ['peer-1', 'peer-2'],
            ['peer-2', 'peer-3'],
            ['peer-2', 'peer-8'],
            ['peer-3', 'peer-4'],
            ['peer-3', 'peer-5'],
            ['peer-4', 'peer-5'],
            ['peer-4', 'peer-6'],
            ['peer-5', 'peer-7'],
            ['peer-6', 'peer-7'],
            ['peer-6', 'peer-8'],
            ['peer-7', 'peer-9'],
            ['peer-8', 'peer-9']
        ]);

        const planned = computeDeadLinkFixturePlan({ group, previous, config, reports: [createDeadLinkFixtureReport('peer-2', 'peer-1')] });

        expect(planned.snapshot.nextHopsBySessionId).toEqual({
            ...previous.nextHopsBySessionId,
            'peer-1': ['peer-9'],
            'peer-2': ['peer-3', 'peer-8'],
            'peer-9': ['peer-1', 'peer-7', 'peer-8']
        });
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

describe('a player that everyone who could take it reported', () => {
    it('keeps its link to the only other player', () => {
        const group = createDeadLinkFixtureRoom(2);
        const previous = formRoom(group);

        expect(computeDeadLinkFixturePlan({ group, previous, reports: [createDeadLinkFixtureReport('peer-1', 'peer-2')] }).snapshot).toBe(previous);
    });

    it.each([3, 4, 5, 6])('was the only neighbour of all: the others are connected without it, in a room of %i', (memberCount) => {
        const group = createDeadLinkFixtureRoom(memberCount);
        const others = createRtcTopologyMemberIds(memberCount).slice(1);
        const previous = withLinks(formRoom(group, TREE), others.map((other) => ['peer-1', other] as const));

        const planned = computeDeadLinkFixturePlan({
            group,
            previous,
            config: TREE,
            reports: others.map((other) => createDeadLinkFixtureReport(other, 'peer-1'))
        });

        expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
        expect(readNextHops(planned.snapshot, 'peer-1')).toHaveLength(1);
    });

    it('is hung on the third when two in a room of three report each other', () => {
        const group = createDeadLinkFixtureRoom(3);
        const planned = computeDeadLinkFixturePlan({
            group,
            previous: formRoom(group),
            reports: [createDeadLinkFixtureReport('peer-1', 'peer-2'), createDeadLinkFixtureReport('peer-2', 'peer-1')]
        });

        expect(planned.snapshot.nextHopsBySessionId).toEqual({ 'peer-1': ['peer-3'], 'peer-2': ['peer-3'], 'peer-3': ['peer-1', 'peer-2'] });
    });

    it('chooses after one with fewer players left to choose from, so nobody hangs on its reporter without need', () => {
        const group = createDeadLinkFixtureRoom(5);
        const config = { ...TREE, degreeLimit: 3 };
        const links = [['peer-4', 'peer-3'], ['peer-2', 'peer-4'], ['peer-2', 'peer-5']] as const;

        const planned = computeDeadLinkFixturePlan({
            group,
            previous: formRoom(group, config),
            config,
            reports: links.map(([reporter, reported]) => createDeadLinkFixtureReport(reporter, reported))
        });

        expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
        expect(planned.snapshot.nextHopsBySessionId).toMatchObject({ 'peer-3': ['peer-2'], 'peer-4': ['peer-1'], 'peer-5': ['peer-1'] });
    });
});

describe('a room without a place for every reported player', () => {
    it('is planned a few times only, however many players are reported', () => {
        const memberCount = 200;
        const config = { ...MESH, degreeLimit: 3 };
        const group = createDeadLinkFixtureRoom(memberCount);
        const sessionIds = createRtcTopologyMemberIds(memberCount);
        const reports = sessionIds.flatMap((reporter, index) =>
            [1, 2, 3].map((step) => createDeadLinkFixtureReport(reporter, sessionIds[(index + step) % memberCount], index))
        );
        const previous = formRoom(group, config);
        const plans = vi.spyOn(RtcTopologyPlanner.prototype, 'plan');

        const planned = computeDeadLinkFixturePlan({ group, previous, config, reports });

        expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
        expect(plans.mock.calls.length).toBeLessThanOrEqual(Math.ceil(Math.log2(memberCount)) + 2);
        plans.mockRestore();
    });

    it.each([
        { order: 'the older report', acceptedAt: [300, 100, 200], restored: 'peer-4' },
        { order: 'the lower session id of equally old reports', acceptedAt: [100, 100, 100], restored: 'peer-3' }
    ])('gives the role back by $order first', ({ acceptedAt, restored }) => {
        // Two links at most: two players have two free places between them, and three are reported.
        const group = createDeadLinkFixtureRoom(5);
        const receivers = ['peer-3', 'peer-4', 'peer-5'];

        const planned = computeDeadLinkFixturePlan({
            group,
            previous: formRoom(group, TWO_LINK_TREE),
            config: TWO_LINK_TREE,
            reports: receivers.map((reported, index) => createDeadLinkFixtureReport('peer-1', reported, acceptedAt[index]))
        });

        expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
        expect(receivers.filter((receiver) => readNextHops(planned.snapshot, receiver).length > 1)).toEqual([restored]);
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

    it('is the fallback of a star that is too big for the whole room, though its relays alone would fit one', () => {
        const group = createDeadLinkFixtureRoom(7);
        const formed = formRoom(group, STAR);
        const relay = findRelay(formed);
        const [reporter] = readNextHops(formed, relay) as [string];

        const planned = computeDeadLinkFixturePlan({
            group,
            previous: formed,
            config: STAR,
            reports: [createDeadLinkFixtureReport(reporter, relay)]
        });

        expect([formed.topology, planned.snapshot.topology]).toEqual(['tree', 'tree']);
        expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
    });

    it('is chosen for the whole room when the reshape gate holds the kind: seven players do not fit the star of six', () => {
        const star = formRoom(createDeadLinkFixtureRoom(6), STAR);
        const planned = computeDeadLinkFixturePlan({
            group: createDeadLinkFixtureRoom(7),
            previous: star,
            reshape: { reshape: 'held' },
            reports: [createDeadLinkFixtureReport('peer-1', 'peer-2')]
        });

        expect(planned.snapshot.topology).toBe('tree');
    });
});

describe('an unchanged set of reports', () => {
    it('keeps the tree that the repair around a reported player made deeper below the leader', () => {
        const group = toRtcTopologyGroupWithDirector(createDeadLinkFixtureRoom(5), 'peer-2');
        const reports = [createDeadLinkFixtureReport('peer-3', 'peer-1')];

        const first = computeDeadLinkFixturePlan({ group, previous: formRoom(group, TREE), config: TREE, reports }).snapshot;

        expect(computeDeadLinkFixturePlan({ group, previous: first, config: TREE, reports }).snapshot).toBe(first);
    });

    it.each([{ config: TREE }, { config: MESH }])('leaves the layout in place when one player joins: $config.topologyKind', ({ config }) => {
        const group = createDeadLinkFixtureRoom(8);
        const reports = ['peer-2', 'peer-3', 'peer-4'].map((reported) => createDeadLinkFixtureReport('peer-1', reported));
        const reported = computeDeadLinkFixturePlan({ group, previous: formRoom(group, config), config, reports }).snapshot;

        const joined = computeDeadLinkFixturePlan({ group: createDeadLinkFixtureRoom(9), previous: reported, config, reports });

        expect(joined.derivation).toEqual({ method: 'incremental' });
        expect(reports.map((report) => readNextHops(joined.snapshot, report.reportedSessionId)))
            .toEqual(reports.map((report) => readNextHops(reported, report.reportedSessionId)));
    });

    it('keeps the tree of a reported leader, however often the room is rebuilt', () => {
        const group = toRtcTopologyGroupWithDirector(createDeadLinkFixtureRoom(15), 'peer-1');
        const config = { ...TREE, degreeLimit: 3, meshParamK: 1 };
        const formed = formRoom(group, config);
        const [reporter] = readNextHops(formed, 'peer-1') as [string];
        const planning = { group, config, intent: 'full-rebuild', reports: [createDeadLinkFixtureReport(reporter, 'peer-1')] } as const;

        const first = computeDeadLinkFixturePlan({ ...planning, previous: formed });
        const again = computeDeadLinkFixturePlan({ ...planning, previous: first.snapshot });

        expect(readNextHops(first.snapshot, 'peer-1')).toHaveLength(1);
        expect(again.snapshot).toBe(first.snapshot);
    });

    it('keeps the layout where every reported player has a place, whatever the room and the plan', () => {
        const random = createSeededRandom(1225);
        for (let room = 0; room < 150; room += 1) {
            const planning = createRandomPlanning(random);
            const { group, reports } = planning;
            const formed = formRoom(group, planning.config);
            const first = computeDeadLinkFixturePlan({ ...planning, previous: formed }).snapshot;
            // A rebuild weighs the measurements of the layout it starts from, so with measurements it can change a few times more.
            const rebuilds = planning.intent === 'full-rebuild' && planning.rttMeasurements.length > 0 ? 4 : 0;
            const settled = Array.from({ length: rebuilds }).reduce<RallarOverlayTopologySnapshot>(
                (previous) => computeDeadLinkFixturePlan({ ...planning, previous }).snapshot,
                first
            );
            const again = computeDeadLinkFixturePlan({ ...planning, previous: settled }).snapshot;
            const description = JSON.stringify({ ...planning, group: group.activeSessions.length, rttMeasurements: planning.rttMeasurements.length });

            expect(readLayoutFaults(settled, group), description).toEqual([]);
            expect(reports.filter((report) => readNextHops(settled, report.reportedSessionId).length !== 1), description).toEqual([]);
            expect(again, description).toBe(settled);
        }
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

describe('a player whose report has ended', () => {
    it.each([{ degreeLimit: 3 }, { degreeLimit: 5 }])(
        'gets links as one that joins, so a mesh of limit $degreeLimit is not thinner after ten ended reports',
        ({ degreeLimit }) => {
            const group = createDeadLinkFixtureRoom(15);
            const config: GroupTopologyConfigPatch = { ...MESH, degreeLimit };
            const random = createSeededRandom(7);
            const formed = computeDeadLinkFixturePlan({ group, reports: [], previous: undefined, config }).snapshot;

            let snapshot = formed;
            for (let round = 0; round < 10; round += 1) {
                const reported = createRtcTopologyMemberIds(15)[Math.floor(random() * 15)];
                const reports = [createDeadLinkFixtureReport(readNextHops(snapshot, reported)[0], reported)];
                const during = computeDeadLinkFixturePlan({ group, reports, previous: snapshot, config }).snapshot;
                snapshot = computeDeadLinkFixturePlan({ group, reports: [], returning: [reported], previous: during, config }).snapshot;

                expect(readLayoutFaults(snapshot, group)).toEqual([]);
                expect(readNextHops(snapshot, reported).length).toBeGreaterThan(1);
            }

            expect(countLinks(snapshot)).toBeGreaterThanOrEqual(countLinks(formed) * 0.9);
        }
    );

    it('gets its links while a report about another player still counts', () => {
        const group = createDeadLinkFixtureRoom(15);
        const formed = computeDeadLinkFixturePlan({ group, reports: [], previous: undefined, config: MESH }).snapshot;
        const lasting = createDeadLinkFixtureReport(readNextHops(formed, 'peer-4')[0], 'peer-4');
        const ended = createDeadLinkFixtureReport(readNextHops(formed, 'peer-9')[0], 'peer-9');
        const during = computeDeadLinkFixturePlan({ group, reports: [lasting, ended], previous: formed, config: MESH }).snapshot;

        const after = computeDeadLinkFixturePlan({
            group,
            reports: [lasting],
            returning: ['peer-9'],
            previous: during,
            config: MESH
        }).snapshot;

        expect(readLayoutFaults(after, group)).toEqual([]);
        expect(readNextHops(after, 'peer-9').length).toBeGreaterThan(1);
        expect(readNextHops(after, 'peer-4')).toEqual(readNextHops(during, 'peer-4'));
        expect(after.version).toBe(during.version + 1);
    });

    it('keeps its place in a tree, where one link is what a player that joins gets', () => {
        const group = createDeadLinkFixtureRoom(15);
        const formed = formRoom(group);
        const relay = findRelay(formed);
        const reports = [createDeadLinkFixtureReport(readNextHops(formed, relay)[0], relay)];
        const during = computeDeadLinkFixturePlan({ group, reports, previous: formed }).snapshot;

        const after = computeDeadLinkFixturePlan({ group, reports: [], returning: [relay], previous: during });

        expect(after.changed).toBe(false);
        expect(after.snapshot).toEqual(during);
    });

    // A report that ended because its reporter left is named by every plan until its time is over.
    it.each(['membership-delta', 'full-rebuild'] as const)('is planned once, and the same again however often it is named: %s', (intent) => {
        const random = createSeededRandom(11);
        for (let round = 0; round < 300; round += 1) {
            const members = createRtcTopologyMemberIds(3 + Math.floor(random() * (round % 3 === 2 ? 4 : 18)));
            const group = createDeadLinkFixtureRoom(members.length);
            const config = [TREE, MESH, STAR][round % 3];
            const formed = computeDeadLinkFixturePlan({ group, reports: [], previous: undefined, config }).snapshot;
            const reported = members[Math.floor(random() * members.length)];
            const reports = [createDeadLinkFixtureReport(readNextHops(formed, reported)[0], reported)];
            const during = computeDeadLinkFixturePlan({ group, reports, previous: formed, config }).snapshot;
            const ended = { group, reports: [], returning: [reported], config, intent };

            const after = computeDeadLinkFixturePlan({ ...ended, previous: during }).snapshot;

            expect(readLayoutFaults(after, group)).toEqual([]);
            expect(computeDeadLinkFixturePlan({ ...ended, previous: after }).snapshot).toEqual(after);
        }
    });

    it('is the middle of a star again', () => {
        const group = createDeadLinkFixtureRoom(4);
        const formed = formRoom(group);
        const middle = findRelay(formed);
        const reports = [createDeadLinkFixtureReport(readNextHops(formed, middle)[0], middle)];
        const during = computeDeadLinkFixturePlan({ group, reports, previous: formed, config: STAR }).snapshot;

        const after = computeDeadLinkFixturePlan({ group, reports: [], returning: [middle], previous: during, config: STAR }).snapshot;

        expect(after.nextHopsBySessionId).toEqual(formed.nextHopsBySessionId);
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
    )('leaves the reported player one link: $plan', ({ intent, measured, reshape }) => {
        for (const config of [TREE, MESH]) {
            const group = createDeadLinkFixtureRoom(15);
            const previous = formRoom(group, config);
            const relay = findRelay(previous);
            const [reporter] = readNextHops(previous, relay) as [string];

            const planned = computeDeadLinkFixturePlan({
                group,
                previous,
                config,
                intent,
                reshape,
                // The reported player is the nearest of all: a plan that weighed it as a relay would use it.
                rttMeasurements: measured
                    ? createRtcTopologyFixtureRttMeasurements(createRtcTopologyMemberIds(15), (from, to) => from === relay || to === relay ? 1 : 100)
                    : [],
                reports: [createDeadLinkFixtureReport(reporter, relay)]
            });

            expect(readLayoutFaults(planned.snapshot, group)).toEqual([]);
            expect(readNextHops(planned.snapshot, relay)).toHaveLength(1);
            expect(readNextHops(planned.snapshot, relay)).not.toContain(reporter);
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

/** A room of 4 to 24 players, led or not, with places enough for one to three reports, and one way to plan it. */
function createRandomPlanning(random: () => number) {
    const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
    const memberCount = 4 + Math.floor(random() * 21);
    const sessionIds = createRtcTopologyMemberIds(memberCount);
    const leaderless = createDeadLinkFixtureRoom(memberCount);
    const group = pick([leaderless, toRtcTopologyGroupWithDirector(leaderless, pick(sessionIds))]);
    const config = pick([{}, TREE, { ...TREE, degreeLimit: 3 }, MESH]);
    const formed = formRoom(group, config);
    return {
        group,
        config,
        intent: pick(['full-rebuild', 'membership-delta'] as const),
        reshape: pick([{ reshape: 'allowed', wantedReasons: [] }, { reshape: 'held' }] as const),
        rttMeasurements: pick([[], createRtcTopologyFixtureRttMeasurements(sessionIds, () => 1 + Math.floor(random() * 200))]),
        reports: Array.from({ length: pick([1, 2, 3]) }, () => {
            const reported = pick(sessionIds);
            return createDeadLinkFixtureReport(pick(readNextHops(formed, reported)), reported);
        })
    };
}

function formRoom(group: GroupSnapshot, config?: GroupTopologyConfigPatch): RallarOverlayTopologySnapshot {
    return computeDeadLinkFixturePlan({ group, previous: undefined, reports: [], config }).snapshot;
}

/** A mesh of 6 to 20 players in which as many have left and others joined, so that its free places are few. */
function createMeshAfterJoinsAndLeaves(random: () => number, config: GroupTopologyConfigPatch) {
    const memberCount = 6 + Math.floor(random() * 15);
    let group = createDeadLinkFixtureRoom(memberCount);
    let snapshot = formRoom(group, config);
    for (let change = 0; change < memberCount * 2; change += 1) {
        const present = group.activeSessions.map((session) => session.sessionId);
        const absent = createRtcTopologyMemberIds(memberCount * 2).filter((sessionId) => !present.includes(sessionId));
        const [leaver, joiner] = [present, absent].map((ids) => ids[Math.floor(random() * ids.length)]);
        const next = change % 2 === 0 ? present.filter((sessionId) => sessionId !== leaver) : [...present, joiner];
        group = createRtcTopologyGroupSnapshot('dead-link-group', next);
        snapshot = computeDeadLinkFixturePlan({ group, previous: snapshot, reports: [], config }).snapshot;
    }
    return { group, snapshot };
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

function countLinks(snapshot: RallarOverlayTopologySnapshot): number {
    return snapshot.activeSessionIds.reduce((links, sessionId) => links + readNextHops(snapshot, sessionId).length, 0) / 2;
}
