import { describe, expect, it } from 'vitest';

import type { RtcDeadLinkReportInForce } from '@shared-server/rallar-system/topology/planning/dead-link/rtc-dead-link-report.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { createRtcTopologyFixtureRttMeasurements } from '../rtc-topology-planning-fixtures.ts';
import {
    computeDeadLinkFixturePlan,
    createDeadLinkFixtureReport,
    createDeadLinkFixtureRoom,
    readLayoutFaults,
    readNextHops
} from './dead-link-planning-fixtures.ts';

type Link = readonly [string, string];

const GROUP = createDeadLinkFixtureRoom(16);
const FORMED = computeDeadLinkFixturePlan({ group: GROUP, previous: undefined, reports: [] }).snapshot;
const IDS = FORMED.activeSessionIds;
const LEFT = IDS.slice(0, 8);
const RIGHT = IDS.slice(8);
/** Two rings of eight players, joined by one link. */
const TWO_RINGS = toMesh([...toRing(LEFT), ...toRing(RIGHT), [LEFT[0], RIGHT[0]]]);

const PLAYERS_WITHOUT_A_FREE_PLACE = IDS.slice(0, 14);
const [LAST_BUT_ONE, LAST] = IDS.slice(14);
/** Fourteen players with five links each; the last two players hang on the first two by one link. */
const FULL_MESH = toMesh([
    ...[1, 2].flatMap((distance) =>
        PLAYERS_WITHOUT_A_FREE_PLACE.map((sessionId, index): Link => [
            sessionId,
            PLAYERS_WITHOUT_A_FREE_PLACE[(index + distance) % 14]
        ])
    ).slice(1),
    ...PLAYERS_WITHOUT_A_FREE_PLACE.slice(0, 7).map((sessionId, index): Link => [sessionId, PLAYERS_WITHOUT_A_FREE_PLACE[index + 7]]),
    [IDS[0], LAST_BUT_ONE],
    [IDS[1], LAST]
]);
/** The last player and the one it hangs on report each other: it is there, and needs another link. */
const LAST_PLAYER_CUT_OFF: RtcDeadLinkReportInForce = { ...createDeadLinkFixtureReport(IDS[1], LAST), answered: true };

const LAST_BUT_ONE_REPORTED = createDeadLinkFixtureReport(IDS[0], LAST_BUT_ONE);

describe('dead-link reports in a mesh', () => {
    it('add one link when the one connection dies on which two parts depend, and take none away', () => {
        const reports = [createDeadLinkFixtureReport(LEFT[0], RIGHT[0])];

        const planned = plan(TWO_RINGS, reports);

        expect(planned.version).toBe(TWO_RINGS.version + 1);
        expect(readLayoutFaults(planned, GROUP)).toEqual([]);
        expect(isLinkedWithout(planned, [[LEFT[0], RIGHT[0]]], [])).toBe(true);
        expect(readLinks(planned)).toEqual(expect.arrayContaining([...readLinks(TWO_RINGS)]));
        expect(readLinks(planned)).toHaveLength(readLinks(TWO_RINGS).length + 1);
    });

    it('link the players with the fewest links, and one whom a user reports only when no other is left', () => {
        const [reporter, reported] = [LEFT[2], LEFT[1]];

        const planned = plan(TWO_RINGS, [createDeadLinkFixtureReport(LEFT[0], RIGHT[0]), createDeadLinkFixtureReport(reporter, reported, 1_001)]);

        expect(readLinks(planned)).toHaveLength(readLinks(TWO_RINGS).length + 1);
        expect(readNextHops(planned, LEFT[0])).toEqual(readNextHops(TWO_RINGS, LEFT[0]));
        expect(readNextHops(planned, reported)).toEqual(readNextHops(TWO_RINGS, reported));
    });

    it('change nothing for a player at the end of a branch, whom its only neighbour reports', () => {
        const branch = toMesh([...toRing(IDS.slice(0, 15)), [IDS[0], LAST]]);

        expect(plan(branch, [createDeadLinkFixtureReport(IDS[0], LAST)])).toBe(branch);
    });

    it('add a link around a player whom two users report, where the others depend on it', () => {
        const vanished = RIGHT[0];
        const reports = [createDeadLinkFixtureReport(LEFT[0], vanished), createDeadLinkFixtureReport(RIGHT[1], vanished, 1_001)];

        const planned = plan(TWO_RINGS, reports);

        expect(readLayoutFaults(planned, GROUP)).toEqual([]);
        expect(isLinkedWithout(planned, [], [vanished])).toBe(true);
    });

    it('change nothing while the players still reach each other', () => {
        const inOneRing = [createDeadLinkFixtureReport(LEFT[3], LEFT[4])];
        const oneUserAboutThePlayerBetweenTheRings = [createDeadLinkFixtureReport(RIGHT[1], RIGHT[0])];
        const twoUsersAboutAPlayerOfOneRing = [
            createDeadLinkFixtureReport(LEFT[3], LEFT[4]),
            createDeadLinkFixtureReport(LEFT[5], LEFT[4], 1_001)
        ];

        expect(plan(TWO_RINGS, inOneRing)).toBe(TWO_RINGS);
        expect(plan(TWO_RINGS, oneUserAboutThePlayerBetweenTheRings)).toBe(TWO_RINGS);
        expect(plan(TWO_RINGS, twoUsersAboutAPlayerOfOneRing)).toBe(TWO_RINGS);
    });

    it('still count a player that has answered, whoever reports it', () => {
        const between = RIGHT[0];
        const reports = [LEFT[0], RIGHT[1]].map((reporter) => ({ ...createDeadLinkFixtureReport(reporter, between), answered: true }));

        const planned = plan(TWO_RINGS, reports);

        expect(isLinkedWithout(planned, [[LEFT[0], between], [RIGHT[1], between]], [])).toBe(true);
    });

    it('change nothing when a joined mesh of the default setting is planned again with all, one or none of them', () => {
        const reports = [createDeadLinkFixtureReport(LEFT[0], RIGHT[0]), createDeadLinkFixtureReport(RIGHT[1], RIGHT[0], 1_001)];
        const planned = plan(TWO_RINGS, reports);

        expect(plan(planned, reports)).toBe(planned);
        expect(plan(planned, reports.slice(0, 1))).toBe(planned);
        expect(plan(planned, reports.slice(1))).toBe(planned);
        expect(plan(planned, [])).toBe(planned);
    });

    it('keep the added link after their end, when the mesh is planned from delay measurements', () => {
        const player = RIGHT[0];
        const neighbours = readNextHops(FORMED, player);
        const deadLinks = neighbours.map((neighbour): Link => [neighbour, player]);
        const reports = neighbours.map((neighbour) => ({ ...createDeadLinkFixtureReport(neighbour, player), answered: true }));
        const joined = plan(FORMED, reports);
        const measuredAnew = (deadLinkReports: readonly RtcDeadLinkReportInForce[]) =>
            computeDeadLinkFixturePlan({
                group: GROUP,
                previous: joined,
                reports: deadLinkReports,
                intent: 'full-rebuild',
                rttMeasurements: createRtcTopologyFixtureRttMeasurements(IDS, (from, to) =>
                    [from, to].includes(player) && !includesLink(deadLinks, from, to) ? 200 : 20)
            }).snapshot;
        expect(isLinkedWithout(joined, deadLinks, [])).toBe(true);

        expect(isLinkedWithout(measuredAnew([]), deadLinks, [])).toBe(false);
        expect(isLinkedWithout(measuredAnew(reports.map((report) => ({ ...report, ended: true }))), deadLinks, [])).toBe(true);
    });

    it('take a dead link away where a player has no free place', () => {
        const [hub, ...others] = LEFT;
        const full = toMesh([...others.slice(0, 4).map((other): Link => [hub, other]), ...toRing(others), ...toRing(RIGHT), [hub, RIGHT[0]]]);
        expect(readNextHops(full, hub)).toHaveLength(5);

        const planned = plan(full, [createDeadLinkFixtureReport(hub, RIGHT[0])]);

        expect(readLayoutFaults(planned, GROUP)).toEqual([]);
        expect(readNextHops(planned, hub)).toHaveLength(5);
        expect(isLinkedWithout(planned, [[hub, RIGHT[0]]], [])).toBe(true);
    });

    it('take a link to a vanished player away where no player has a free place', () => {
        const vanished = IDS[5];
        const reports = [IDS[9], IDS[10]].map((reporter) => createDeadLinkFixtureReport(reporter, vanished));
        expect(readNextHops(FULL_MESH, vanished)).toHaveLength(5);

        const planned = plan(FULL_MESH, [LAST_PLAYER_CUT_OFF, LAST_BUT_ONE_REPORTED, ...reports]);

        expect(readLayoutFaults(planned, GROUP)).toEqual([]);
        expect(readNextHops(planned, vanished)).toHaveLength(4);
        expect(isLinkedWithout(planned, [[IDS[1], LAST]], [vanished, LAST_BUT_ONE])).toBe(true);
    });

    it('change nothing when the only place to free holds the last link of another player', () => {
        expect(plan(FULL_MESH, [LAST_PLAYER_CUT_OFF, LAST_BUT_ONE_REPORTED])).toBe(FULL_MESH);
    });

    it('take a dead link away before one to a player whom two others report, who may still be there', () => {
        const [player, reported, ...others] = LEFT;
        const deadNeighbours = RIGHT.slice(0, 4);
        const full = toMesh([
            ...[reported, ...deadNeighbours].map((neighbour): Link => [player, neighbour]),
            ...toRing([reported, ...others]),
            ...toRing(RIGHT),
            [others[2], RIGHT[4]]
        ]);

        const planned = plan(full, [
            ...deadNeighbours.map((neighbour) => ({ ...createDeadLinkFixtureReport(neighbour, player), answered: true })),
            createDeadLinkFixtureReport(others[0], reported),
            createDeadLinkFixtureReport(others.at(-1)!, reported, 1_001)
        ]);

        expect(readLayoutFaults(planned, GROUP)).toEqual([]);
        expect(planned.version).toBe(full.version + 1);
        expect(readNextHops(planned, player)).toHaveLength(5);
        expect(readNextHops(planned, player)).toContain(reported);
    });
});

function plan(previous: RallarOverlayTopologySnapshot, reports: readonly RtcDeadLinkReportInForce[]): RallarOverlayTopologySnapshot {
    return computeDeadLinkFixturePlan({ group: GROUP, previous, reports }).snapshot;
}

function toRing(sessionIds: readonly string[]): readonly Link[] {
    return sessionIds.map((sessionId, index) => [sessionId, sessionIds[(index + 1) % sessionIds.length]]);
}

function toMesh(links: readonly Link[]): RallarOverlayTopologySnapshot {
    const nextHopsBySessionId = Object.fromEntries(IDS.map((sessionId) => [
        sessionId,
        links.flatMap(([from, to]) => from === sessionId ? [to] : to === sessionId ? [from] : []).sort()
    ]));
    return { ...FORMED, nextHopsBySessionId };
}

function includesLink(links: readonly Link[], from: string, to: string): boolean {
    return links.some((link) => link.includes(from) && link.includes(to));
}

function readLinks(layout: RallarOverlayTopologySnapshot): readonly string[] {
    return layout.activeSessionIds.flatMap((from) => readNextHops(layout, from).filter((to) => from < to).map((to) => `${from} ${to}`));
}

/** Whether all players but the vanished ones reach each other, over links that are not dead. */
function isLinkedWithout(layout: RallarOverlayTopologySnapshot, deadLinks: readonly Link[], vanished: readonly string[]): boolean {
    const living = layout.activeSessionIds.filter((sessionId) => !vanished.includes(sessionId));
    const reached = new Set(living.slice(0, 1));
    for (const from of reached) {
        readNextHops(layout, from)
            .filter((to) => living.includes(to) && !includesLink(deadLinks, from, to))
            .forEach((to) => reached.add(to));
    }
    return reached.size === living.length;
}
