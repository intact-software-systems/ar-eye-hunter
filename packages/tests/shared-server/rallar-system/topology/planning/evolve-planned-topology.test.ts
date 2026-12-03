import { describe, expect, it } from 'vitest';

import { validateGroupTopologyNextHops } from '@shared-graph/group-topology-validation.ts';
import { computeRtcTopologyPlan, type ComputedRtcTopologyPlan } from '@shared-server/rallar-system/topology/planning/rtc-topology-planner.ts';
import { RallarRtcTopologyService, type RallarRtcTopologyUpdateResult } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import type { AuditStamp, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { createTestGroup } from '../../../../create-test-group.ts';
import {
    computeRtcTopologyHopEccentricity,
    createCentralRtcTopologyRttMeasurements,
    createRtcTopologyGroupSnapshot,
    createRtcTopologyMemberIds,
    toRtcTopologyGroupWithDirector
} from '../rtc-topology-test-fixtures.ts';

// The incremental-evolution contract, exercised through the planning kernel
// exactly as the durable group-revision work path drives it: seeded
// membership-delta plans preserve the previous structure (edge churn bounded
// by O(degree) per change), stay deterministic given an equal previous, and
// pass the same invariant validator as a full rebuild.
describe('evolve planned topology through the kernel', () => {
    // The tree and mesh update algorithms repair a single join or leave in
    // place at every size measured here, so each tier pins that the plan was
    // evolved and that no evolution was rejected as invalid.
    it.each([
        { memberCount: 8, kind: 'tree' },
        { memberCount: 20, kind: 'mesh' },
        { memberCount: 50, kind: 'mesh' }
    ])(
        'bounds single join/leave churn by O(degree) at N=$memberCount ($kind)',
        ({ memberCount, kind }) => {
            const members = createMemberIds(memberCount);
            const service = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 100 });
            const formed = service.planGroupTopologyAt(
                createGroupSnapshot('evolve-group', members, 1),
                [],
                { planningIntent: 'membership-delta' },
                100
            );
            expect(formed.snapshot.topology).toBe(kind);
            const churnBudget = 2 * (formed.snapshot.degreeLimit + 1);

            const joined = service.planGroupTopologyAt(
                createGroupSnapshot('evolve-group', [...members, 'session-joiner-901'], 2),
                [],
                { previous: formed.snapshot, planningIntent: 'membership-delta' },
                200
            );
            expect(service.readMetrics().incrementalPlanCount).toBe(1);
            expect(edgeChurn(formed, joined)).toBeLessThanOrEqual(churnBudget);
            expectValidPlan(joined);

            const leaver = members[Math.floor(memberCount / 2)];
            const remaining = members.filter((sessionId) => sessionId !== leaver);
            const left = service.planGroupTopologyAt(
                createGroupSnapshot('evolve-group', remaining, 3),
                [],
                { previous: formed.snapshot, planningIntent: 'membership-delta' },
                300
            );
            expect(service.readMetrics().incrementalPlanCount).toBe(2);
            expect(service.readMetrics().incrementalPlanInvariantFallbackCount).toBe(0);
            expect(edgeChurn(formed, left)).toBeLessThanOrEqual(churnBudget);
            expectValidPlan(left);
        }
    );

    it('evolves deterministically for shuffled input orders given an equal previous', () => {
        const members = createMemberIds(20);
        const service = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 100 });
        const formed = service.planGroupTopologyAt(
            createGroupSnapshot('evolve-group', members, 1),
            [],
            { planningIntent: 'membership-delta' },
            100
        );

        const nextMembers = [...members, 'session-joiner-901'];
        const planned = [nextMembers, [...nextMembers].reverse()].map((order) =>
            new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 200 }).planGroupTopologyAt(
                createGroupSnapshot('evolve-group', order, 2),
                [],
                { previous: formed.snapshot, planningIntent: 'membership-delta' },
                200
            )
        );

        expect(JSON.stringify(planned[0].snapshot.nextHopsBySessionId)).toBe(
            JSON.stringify(planned[1].snapshot.nextHopsBySessionId)
        );
    });

    it('falls back to a full rebuild when the membership delta is too large', () => {
        const members = createMemberIds(20);
        const service = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 100 });
        const formed = service.planGroupTopologyAt(
            createGroupSnapshot('evolve-group', members, 1),
            [],
            { planningIntent: 'membership-delta' },
            100
        );

        const replaced = [
            ...members.slice(0, 10),
            ...createMemberIds(10).map((sessionId) => `${sessionId}-replacement`)
        ];
        const rebuilt = service.planGroupTopologyAt(
            createGroupSnapshot('evolve-group', replaced, 2),
            [],
            { previous: formed.snapshot, planningIntent: 'membership-delta' },
            200
        );

        expect(service.readMetrics().incrementalPlanFallbackFullCount).toBe(1);
        expect(service.readMetrics().incrementalPlanCount).toBe(0);
        expectValidPlan(rebuilt);
    });

    it('plans full rebuilds for non-membership-delta intents', () => {
        const members = createMemberIds(20);
        const service = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 100 });
        const formed = service.planGroupTopologyAt(
            createGroupSnapshot('evolve-group', members, 1),
            [],
            {},
            100
        );

        service.planGroupTopologyAt(
            createGroupSnapshot('evolve-group', [...members, 'session-joiner-901'], 2),
            [],
            { previous: formed.snapshot },
            200
        );

        expect(service.readMetrics().incrementalPlanCount).toBe(0);
        expect(service.readMetrics().incrementalPlanFallbackFullCount).toBe(0);
    });

    it('holds the kind across the hysteresis band and counts the hold', () => {
        const members = createMemberIds(16);
        const service = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 100 });
        const formed = service.planGroupTopologyAt(
            createGroupSnapshot('evolve-group', members, 1),
            [],
            { planningIntent: 'membership-delta' },
            100
        );
        expect(formed.snapshot.topology).toBe('mesh');

        const shrunk = service.planGroupTopologyAt(
            createGroupSnapshot('evolve-group', members.slice(0, 13), 2),
            [],
            { previous: formed.snapshot, planningIntent: 'membership-delta' },
            200
        );

        expect(shrunk.snapshot.topology).toBe('mesh');
        expect(service.readMetrics().hysteresisHeldKindCount).toBe(1);
        expectValidPlan(shrunk);

        const exited = service.planGroupTopologyAt(
            createGroupSnapshot('evolve-group', members.slice(0, 11), 3),
            [],
            { previous: shrunk.snapshot, planningIntent: 'membership-delta' },
            300
        );
        expect(exited.snapshot.topology).toBe('tree');
    });
});

describe('evolve a tree through formation and director appointment', () => {
    it('attaches a burst of joins larger than the delta budget without replacing an existing edge', () => {
        const memberSessionIds = createRtcTopologyMemberIds(30);
        const formed = planTree({
            group: createRtcTopologyGroupSnapshot('evolve-join-burst', memberSessionIds.slice(0, 22)),
            previous: undefined
        });
        const joinedGroup = createRtcTopologyGroupSnapshot('evolve-join-burst', memberSessionIds);

        const joined = planTree({ group: joinedGroup, previous: formed.snapshot });
        const replanned = planTree({ group: joinedGroup, previous: joined.snapshot });

        const formedEdges = edgeSet(formed);
        const joinedEdges = edgeSet(joined);
        expect(formedEdges.size).toBe(21);
        expect([...formedEdges].filter((edge) => !joinedEdges.has(edge))).toEqual([]);
        expect(joinedEdges.size).toBe(29);
        expect(joined.planningObservation).toMatchObject({ incrementalPlanCount: 1, incrementalFallbackReasons: [] });
        expectValidPlan(joined);
        expect(replanned.changed).toBe(false);
        expect(replanned.snapshot.nextHopsBySessionId).toEqual(joined.snapshot.nextHopsBySessionId);
    });

    it.each([
        { memberCount: 30, burstSizes: [3, 4, 15, 7] },
        { memberCount: 30, burstSizes: Array.from({ length: 29 }, () => 1) },
        { memberCount: 50, burstSizes: [5, 10, 20, 14] },
        { memberCount: 50, burstSizes: Array.from({ length: 49 }, () => 1) }
    ])(
        'grows a director-first tree of $memberCount members by join bursts within the director depth bound',
        ({ memberCount, burstSizes }) => {
            const memberSessionIds = createRtcTopologyMemberIds(memberCount);
            const directorSessionId = memberSessionIds[Math.floor(memberCount / 2)]!;
            const joinOrder = [directorSessionId, ...memberSessionIds.filter((sessionId) => sessionId !== directorSessionId)];
            const toDirectedGroup = (count: number) =>
                toRtcTopologyGroupWithDirector(createRtcTopologyGroupSnapshot('evolve-director-first', joinOrder.slice(0, count)), directorSessionId);
            let accepted = planTree({ group: toDirectedGroup(1), previous: undefined });
            let joinedCount = 1;

            for (const burstSize of burstSizes) {
                joinedCount += burstSize;
                const group = toDirectedGroup(joinedCount);
                const joined = planTree({ group, previous: accepted.snapshot });
                const rootedAtDirector = planTree({ group, previous: undefined });
                const replanned = planTree({ group, previous: joined.snapshot });

                expect(joined.planningObservation).toMatchObject({ incrementalPlanCount: 1, incrementalFallbackReasons: [] });
                expect(computeRtcTopologyHopEccentricity(joined.snapshot.nextHopsBySessionId, directorSessionId)).toBeLessThanOrEqual(
                    computeRtcTopologyHopEccentricity(rootedAtDirector.snapshot.nextHopsBySessionId, directorSessionId)
                );
                expect(Math.max(...Object.values(joined.snapshot.nextHopsBySessionId).map((nextHops) => nextHops.length)))
                    .toBeLessThanOrEqual(5);
                expectValidPlan(joined);
                expect(replanned.planningObservation.incrementalFallbackReasons).toEqual([]);
                expect(replanned.snapshot.nextHopsBySessionId).toEqual(joined.snapshot.nextHopsBySessionId);
                accepted = joined;
            }
            expect(joinedCount).toBe(memberCount);
        }
    );

    it('rebuilds a tree when more members leave at once than the delta budget allows', () => {
        const memberSessionIds = createRtcTopologyMemberIds(22);
        const formed = planTree({
            group: createRtcTopologyGroupSnapshot('evolve-leave-burst', memberSessionIds),
            previous: undefined
        });

        const left = planTree({
            group: createRtcTopologyGroupSnapshot('evolve-leave-burst', memberSessionIds.slice(0, 14)),
            previous: formed.snapshot
        });

        expect(left.planningObservation).toMatchObject({
            incrementalPlanCount: 0,
            incrementalFallbackReasons: ['delta-too-large']
        });
        expectValidPlan(left);
    });

    it('keeps the adjacency of a director-rooted tree when a plan changes no member and no leader', () => {
        const memberSessionIds = createRtcTopologyMemberIds(30);
        const group = toRtcTopologyGroupWithDirector(
            createRtcTopologyGroupSnapshot('evolve-same-leader', memberSessionIds),
            'peer-15'
        );
        const rooted = planTree({ group, previous: undefined });

        const replanned = planTree({
            group,
            previous: rooted.snapshot,
            rttMeasurements: createCentralRtcTopologyRttMeasurements(memberSessionIds, 'peer-3')
        });

        expect(replanned.planningObservation).toMatchObject({ incrementalPlanCount: 1, incrementalFallbackReasons: [] });
        expect(replanned.changed).toBe(false);
        expect(replanned.snapshot.nextHopsBySessionId).toEqual(rooted.snapshot.nextHopsBySessionId);
    });

    it('re-roots an accepted tree in place at a director appointed no deeper than the tree rooted at it', () => {
        const memberSessionIds = createRtcTopologyMemberIds(15);
        const leaderless = createRtcTopologyGroupSnapshot('evolve-appointment', memberSessionIds);
        const appointed = toRtcTopologyGroupWithDirector(leaderless, 'peer-12');
        const accepted = planTree({ group: leaderless, previous: undefined });
        const rootedAtDirector = planTree({ group: appointed, previous: undefined });

        const replanned = planTree({ group: appointed, previous: accepted.snapshot });

        expect(computeRtcTopologyHopEccentricity(accepted.snapshot.nextHopsBySessionId, 'peer-12')).toBeLessThanOrEqual(
            computeRtcTopologyHopEccentricity(rootedAtDirector.snapshot.nextHopsBySessionId, 'peer-12')
        );
        expect(replanned.planningObservation).toMatchObject({ incrementalPlanCount: 1, incrementalFallbackReasons: [] });
        expect(replanned.snapshot.nextHopsBySessionId).toEqual(accepted.snapshot.nextHopsBySessionId);
    });

    it('rebuilds an accepted tree around a director appointed deeper than the tree rooted at it', () => {
        const memberSessionIds = createRtcTopologyMemberIds(15);
        const leaderless = createRtcTopologyGroupSnapshot('evolve-appointment', memberSessionIds);
        const appointed = toRtcTopologyGroupWithDirector(leaderless, 'peer-1');
        const accepted = planTree({ group: leaderless, previous: undefined });
        const rootedAtDirector = planTree({ group: appointed, previous: undefined });

        const replanned = planTree({ group: appointed, previous: accepted.snapshot });

        expect(computeRtcTopologyHopEccentricity(accepted.snapshot.nextHopsBySessionId, 'peer-1')).toBeGreaterThan(
            computeRtcTopologyHopEccentricity(rootedAtDirector.snapshot.nextHopsBySessionId, 'peer-1')
        );
        expect(replanned.planningObservation).toMatchObject({
            incrementalPlanCount: 0,
            incrementalFallbackReasons: ['leader-rooting']
        });
        expect(replanned.snapshot.nextHopsBySessionId).toEqual(rootedAtDirector.snapshot.nextHopsBySessionId);
    });
});

describe('evolve a tree with the reshape held', () => {
    it('attaches a joining director by the tree\'s insert and hangs the other joiners breadth-first from it', () => {
        const memberSessionIds = createRtcTopologyMemberIds(9);
        const formed = planTree({ group: createRtcTopologyGroupSnapshot('evolve-held-director', memberSessionIds.slice(0, 6)), previous: undefined });
        const group = toRtcTopologyGroupWithDirector(createRtcTopologyGroupSnapshot('evolve-held-director', memberSessionIds), 'peer-7');

        const joined = computeRtcTopologyPlan(
            { topologyKind: 'tree', degreeLimit: 5, rttReportingDegreeLimit: 5 },
            {
                group,
                rttMeasurements: [],
                previous: formed.snapshot,
                updateOptions: { planningIntent: 'membership-delta', reshape: { reshape: 'held' } },
                nowEpochMs: 100
            }
        );

        expect(joined.planningObservation).toMatchObject({ incrementalPlanCount: 1, incrementalFallbackReasons: [] });
        expect(joined.heldReshapeReasons).toEqual(['leader-rooting']);
        expect(joined.snapshot.nextHopsBySessionId['peer-7']).toHaveLength(3);
        expect(joined.snapshot.nextHopsBySessionId['peer-8']).toEqual(['peer-7']);
        expect(joined.snapshot.nextHopsBySessionId['peer-9']).toEqual(['peer-7']);
        expectValidPlan(joined);
    });
});

interface PlanTreeInput {
    readonly group: GroupSnapshot;
    readonly previous: RallarOverlayTopologySnapshot | undefined;
    readonly rttMeasurements?: readonly RttMeasurementInfo[];
}

function planTree(input: PlanTreeInput): ComputedRtcTopologyPlan {
    return computeRtcTopologyPlan(
        { topologyKind: 'tree', degreeLimit: 5, rttReportingDegreeLimit: 5 },
        {
            group: input.group,
            rttMeasurements: input.rttMeasurements ?? [],
            previous: input.previous,
            updateOptions: { planningIntent: 'membership-delta' },
            nowEpochMs: 100
        }
    );
}

function edgeChurn(
    left: RallarRtcTopologyUpdateResult,
    right: RallarRtcTopologyUpdateResult
): number {
    const leftEdges = edgeSet(left);
    const rightEdges = edgeSet(right);
    let churn = 0;
    for (const edge of leftEdges) {
        if (!rightEdges.has(edge)) {
            churn += 1;
        }
    }
    for (const edge of rightEdges) {
        if (!leftEdges.has(edge)) {
            churn += 1;
        }
    }
    return churn;
}

function edgeSet(result: RallarRtcTopologyUpdateResult): Set<string> {
    const edges = new Set<string>();
    for (const [from, hops] of Object.entries(result.snapshot.nextHopsBySessionId)) {
        for (const to of hops) {
            edges.add(from < to ? `${from}|${to}` : `${to}|${from}`);
        }
    }
    return edges;
}

function expectValidPlan(result: RallarRtcTopologyUpdateResult): void {
    const validation = validateGroupTopologyNextHops({
        activeSessionIds: new Set(result.snapshot.activeSessionIds),
        nextHopsBySessionId: result.snapshot.nextHopsBySessionId,
        maxDegree: result.snapshot.degreeLimit
    });
    expect(validation.issues).toEqual([]);
}

function createMemberIds(memberCount: number): string[] {
    return Array.from(
        { length: memberCount },
        (_, index) => `session-${String(index + 1).padStart(3, '0')}`
    );
}

function createGroupSnapshot(
    groupId: string,
    memberSessionIds: readonly string[],
    presenceRevision: number
): GroupSnapshot {
    const applicationId = 'app-1';
    const workspaceId = 'workspace-1';
    const ownerPrincipalId = [...memberSessionIds].sort()[0];

    return {
        causalRevision: { groupRevision: 1, presenceRevision },
        group: createTestGroup({
            applicationId,
            workspaceId,
            groupId,
            displayName: groupId,
            activeMemberCount: memberSessionIds.length,
            ownerPrincipalId,
            snapshotVersion: presenceRevision,
            metadataVersion: 0,
            rosterVersion: 1,
            presenceVersion: presenceRevision,
            created: audit(1),
            updated: audit(presenceRevision)
        }),
        members: memberSessionIds.map((sessionId) => ({
            applicationId,
            workspaceId,
            groupId,
            principalId: sessionId,
            role: sessionId === ownerPrincipalId ? 'owner' : 'member',
            status: 'active',
            joined: audit(1),
            updated: audit(presenceRevision),
            left: null,
            removed: null,
            banned: null,
            invitedByPrincipalId: null,
            invitationExpiresAtEpochMs: null
        })),
        activeSessions: memberSessionIds.map((sessionId) => ({
            applicationId,
            workspaceId,
            groupId,
            sessionId,
            principalId: sessionId,
            generationId: 'generation-1',
            connectionGenerationId: 'ws-generation-1',
            publicationKey: null,
            drainingAtEpochMs: null,
            generationVersion: 1,
            status: 'active',
            connectedAtEpochMs: 1,
            lastHeartbeatAtEpochMs: 1,
            expiresAtEpochMs: 10_000_000,
            disconnectedAtEpochMs: null,
            disconnectReason: null
        })),
        memberCount: memberSessionIds.length,
        onlineMemberCount: memberSessionIds.length,
        publicationGrants: []
    };
}

function audit(atEpochMs: number): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'service', serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
}
