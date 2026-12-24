import { describe, expect, it } from 'vitest';

import { resolveDeadLinkReportsOfOneEnd } from '@shared-server/rallar-system/topology/planning/dead-link/resolve-dead-link-reports-of-one-end.ts';
import type { RtcDeadLinkReport } from '@shared-server/rallar-system/topology/planning/dead-link/rtc-dead-link-report.ts';
import type { GroupTopologyConfigPatch } from '@shared/api/graph-topology-management-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import {
    computeDeadLinkFixturePlan,
    createDeadLinkFixtureReport as report,
    createDeadLinkFixtureRoom,
    readLayoutFaults,
    readNextHops
} from './dead-link-planning-fixtures.ts';

const TREE: GroupTopologyConfigPatch = { topologyKind: 'tree' };
const MESH: GroupTopologyConfigPatch = { topologyKind: 'mesh' };

describe('resolveDeadLinkReportsOfOneEnd', () => {
    it('keeps the first of two reports about one link, whichever end made it and whatever their order', () => {
        for (const [from, to] of [['peer-1', 'peer-2'], ['peer-2', 'peer-1']]) {
            const first = report(from, to, 100);
            const second = report(to, from, 101);

            expect(resolveDeadLinkReportsOfOneEnd([first, second])).toEqual([first]);
            expect(resolveDeadLinkReportsOfOneEnd([second, first])).toEqual([first]);
        }
    });

    it('goes by the first report of an end that reported the link twice', () => {
        const ofFirstEnd = [report('peer-1', 'peer-2', 100), report('peer-1', 'peer-2', 200)];

        expect(resolveDeadLinkReportsOfOneEnd([report('peer-2', 'peer-1', 150), ...ofFirstEnd])).toEqual(ofFirstEnd);
    });

    it('keeps the same one of two reports that two servers accepted in the same millisecond', () => {
        const reports = [report('peer-1', 'peer-2', 100), report('peer-2', 'peer-1', 100)];

        const [kept, ...others] = resolveDeadLinkReportsOfOneEnd(reports);

        expect(others).toEqual([]);
        expect(resolveDeadLinkReportsOfOneEnd(reports.toReversed())).toEqual([kept]);
    });

    it('keeps the reports about the player that more users report, although that player reported first', () => {
        const aboutTheOthers = [report('peer-1', 'peer-2', 100), report('peer-1', 'peer-3', 101)];
        const aboutThePlayer = [report('peer-2', 'peer-1', 102), report('peer-3', 'peer-1', 103)];

        expect(resolveDeadLinkReportsOfOneEnd([...aboutTheOthers, ...aboutThePlayer])).toEqual(aboutThePlayer);
    });

    it('counts users, so one user with two sessions does not outweigh the first report', () => {
        const first = report('peer-1', 'peer-2', 100);
        const ofOneUser = ['peer-2', 'peer-3'].map((sessionId) => ({ ...report(sessionId, 'peer-1', 200), reporterPrincipalId: 'one-user' }));

        expect(resolveDeadLinkReportsOfOneEnd([first, ...ofOneUser])).toEqual([first, ofOneUser[1]]);
    });

    it('keeps every report of a link that only one end reported, also two of the same', () => {
        const reports = [report('peer-1', 'peer-2', 100), report('peer-1', 'peer-2', 200), report('peer-2', 'peer-3', 150)];

        expect(resolveDeadLinkReportsOfOneEnd(reports)).toEqual(reports);
    });
});

describe('a room planned with the reports of one end', () => {
    it.each([TREE, MESH].flatMap((config) => [3, 4, 5, 8, 15, 30].map((memberCount) => ({ config, memberCount }))))(
        'passes nothing through a player that lost all its links, although that player reported first: $config.topologyKind of $memberCount',
        ({ config, memberCount }) => {
            const group = createDeadLinkFixtureRoom(memberCount);
            const formed = computeDeadLinkFixturePlan({ group, previous: undefined, reports: [], config }).snapshot;
            for (const lost of formed.activeSessionIds.filter((sessionId) => readNextHops(formed, sessionId).length > 1)) {
                // The player reports its neighbours first, as many as it has places, and is planned; then they all report it.
                const own = readNextHops(formed, lost).slice(0, 3).map((neighbour, index) => report(lost, neighbour, 100 + index));
                const afterItsOwn = planWithReportsOfOneEnd(formed, own);
                const others = readNextHops(formed, lost).slice(0, 2).map((neighbour, index) => report(neighbour, lost, 110 + index));

                const planned = planWithReportsOfOneEnd(afterItsOwn, [...own, ...others]);

                expect(readLayoutFaults(planned, group)).toEqual([]);
                expect(readNextHops(planned, lost)).toHaveLength(1);
                expect(planWithReportsOfOneEnd(planned, [...own, ...others])).toBe(planned);
            }

            function planWithReportsOfOneEnd(
                previous: RallarOverlayTopologySnapshot,
                reports: readonly RtcDeadLinkReport[]
            ): RallarOverlayTopologySnapshot {
                return computeDeadLinkFixturePlan({ group, previous, config, reports: resolveDeadLinkReportsOfOneEnd(reports) }).snapshot;
            }
        }
    );
});
