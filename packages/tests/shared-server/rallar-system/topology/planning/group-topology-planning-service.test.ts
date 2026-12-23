import { describe, expect, it } from 'vitest';

import { validateALTraceId } from '@shared/al-contracts/trace/al-trace-id.ts';
import { createDefaultGroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import { GROUP_LIFECYCLE_STATES, type GroupLifecycleState } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { TopologyReshapePermission } from '@shared/api/topology-plan/topology-reshape-gate.ts';

import type { GroupLifecyclePolicyRead } from '@shared-server/rallar-system/group-state/persistence/group-lifecycle-policy-repository.ts';

import { resolveGroupTopologyConfig } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import {
    computeGroupTopologyFromAuthority,
    validateComputedTopologySnapshot
} from '@shared-server/rallar-system/topology/planning/compute-group-topology-from-authority.ts';
import type { ReconcileGroupTopologyResult } from '@shared-server/rallar-system/topology/planning/group-topology-planning-contracts.ts';
import { GroupTopologyPlanningService } from '@shared-server/rallar-system/topology/planning/group-topology-planning-service.ts';
import { toTopologyReshapeBounds } from '@shared-server/rallar-system/topology/planning/reshape-gate/to-topology-reshape-bounds.ts';
import type { GroupTopologyReplanningRead } from '@shared-server/rallar-system/topology/planning/resolve-topology-plan-action.ts';
import { RallarRtcTopologyService } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import { requirePlannedTopology } from '@shared-test/shared-server/require-planned-topology.ts';
import { createTestGroup } from '../../../../create-test-group.ts';

import { createTopologyTestGroupRef, createTopologyTestGroupSnapshot } from '../config/mutation/group-topology-config-mutation-test-fixtures.ts';
import { toDrainingGroupSnapshot } from '../rtc-topology-test-fixtures.ts';

// The reshape gate is decided by the topology work, not by these planning paths.
const UNGATED_RESHAPE: TopologyReshapePermission = { reshape: 'allowed', wantedReasons: [] };

describe('GroupTopologyPlanningService', () => {
    it('reads one explicit planning authority from query, RTT, and RTC clock owners', async () => {
        const group = createTopologyTestGroupSnapshot();
        const config = resolveGroupTopologyConfig({ requestOptions: { degreeLimit: 7 } });
        const service = createPlanningService({ group, config });

        await expect(
            service.readTopologyPlanningAuthority({
                groupRef: group.group,
                requestOptions: { degreeLimit: 7 }
            })
        ).resolves.toEqual({
            group,
            config,
            kindHysteresisWidths: { meshExitWidth: 4, treeExitWidth: 0 },
            rttReportingDegreeLimit: 7,
            rttMeasurements: [],
            deadLinkReports: [],
            rttReplanMinimumLayoutAgeMs: 15_000,
            replanning: 'auto',
            reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
            nowEpochMs: 2_000
        });
    });

    it('reads the reshape bounds of a stored policy for a room in the stage that follows it', async () => {
        const group = groupWithSessionsIn('active');
        const preset = createDefaultGroupLifecyclePolicy();
        const policy = {
            ...preset,
            topology: { ...preset.topology, reshapeMinIntervalMs: 20_000, reshapeMaxIntervalMs: 45_000 }
        };
        const service = createPlanningService({
            group,
            readLifecyclePolicy: async () => ({ status: 'present', policy })
        });

        const authority = await service.readTopologyPlanningAuthority({ groupRef: group.group });

        expect(authority.reshapeBounds).toEqual({ minIntervalMs: 20_000, maxIntervalMs: 45_000 });
    });

    it('uses newer durable group authority instead of a queued group revision', async () => {
        const queued = createTopologyTestGroupSnapshot();
        const current = {
            ...queued,
            causalRevision: {
                groupRevision: queued.causalRevision.groupRevision + 1,
                presenceRevision: queued.causalRevision.presenceRevision
            },
            group: createTestGroup({
                ...queued.group,
                snapshotVersion: queued.group.snapshotVersion + 1,
                status: 'archived',
                archived: {
                    atEpochMs: 1_500,
                    actor: { kind: 'principal', principalId: 'owner' },
                    reason: null,
                    traceId: null,
                    requestId: null
                },
                deleted: null
            })
        };
        const service = createPlanningService({ group: current });

        const authority = await service.readTopologyPlanningAuthority({
            groupRef: queued.group,
            knownGroup: queued
        });

        expect(authority.group).toBe(current);
    });

    it('uses a newer durable roster instead of a queued group revision', async () => {
        const queued = createTopologyTestGroupSnapshot();
        const current = {
            ...queued,
            causalRevision: {
                groupRevision: queued.causalRevision.groupRevision + 1,
                presenceRevision: queued.causalRevision.presenceRevision
            },
            group: createTestGroup({
                ...queued.group,
                snapshotVersion: queued.group.snapshotVersion + 1,
                rosterVersion: queued.group.rosterVersion + 1,
                activeMemberCount: 2
            }),
            members: [
                ...queued.members,
                {
                    ...queued.members[0],
                    principalId: 'new-member',
                    role: 'member' as const
                }
            ],
            memberCount: 2
        };
        const service = createPlanningService({ group: current });

        const authority = await service.readTopologyPlanningAuthority({
            groupRef: queued.group,
            knownGroup: queued
        });

        expect(authority.group).toBe(current);
    });

    it('materializes an inactive group as a complete removed topology snapshot', () => {
        const group = createTopologyTestGroupSnapshot();
        const inactive = {
            ...group,
            group: createTestGroup({
                ...group.group,
                status: 'archived',
                archived: {
                    atEpochMs: 1_500,
                    actor: { kind: 'principal', principalId: 'owner' },
                    reason: null,
                    traceId: null,
                    requestId: null
                },
                deleted: null
            })
        };
        const result = computeGroupTopologyFromAuthority(
            {
                group: inactive,
                config: resolveGroupTopologyConfig({}),
                kindHysteresisWidths: { meshExitWidth: 4, treeExitWidth: 0 },
                rttReportingDegreeLimit: 5,
                rttMeasurements: [],
                deadLinkReports: [],
                rttReplanMinimumLayoutAgeMs: 15_000,
                replanning: 'debounced',
                reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
                nowEpochMs: 2_000
            },
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        );

        expect(result).toMatchObject({
            previous: null,
            changed: true,
            snapshot: {
                state: 'removed',
                groupRef: createTopologyTestGroupRef(),
                activeSessionIds: [],
                nextHopsBySessionId: {}
            }
        });
    });

    it('returns every deterministic topology issue without throwing', () => {
        const computed = computeGroupTopologyFromAuthority(
            planningAuthority(groupWithSessionsIn('active')),
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        );
        const snapshot = {
            ...requirePlannedTopology(computed).snapshot,
            activeSessionIds: ['session-a', 'session-b'],
            nextHopsBySessionId: { 'session-a': ['inactive-session'] }
        };

        expect(validateComputedTopologySnapshot(snapshot)).toEqual([
            expect.objectContaining({
                code: 'missing-active-session',
                path: ['nextHopsBySessionId', 'session-b']
            }),
            expect.objectContaining({
                code: 'inactive-session-present',
                path: ['nextHopsBySessionId', 'inactive-session']
            }),
            expect.objectContaining({ code: 'disconnected', path: undefined })
        ]);
    });

    it('computes deterministic planning observation without mutating metrics or hidden snapshot state', () => {
        const group = groupWithSessionsIn('active');
        const authority = planningAuthority(group);
        const cleanTopology = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 2_000 });
        const cleanPlanning = createPlanningService({ group, topologyService: cleanTopology });
        const expected = computeGroupTopologyFromAuthority(
            authority,
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        );
        const statefulTopology = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 2_000 });
        statefulTopology.observeCommittedTopologySnapshot(requirePlannedTopology(expected).snapshot);
        expect(computeGroupTopologyFromAuthority(
            authority,
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        )).toEqual(expected);
        expect(requirePlannedTopology(expected).planningObservation).toEqual({
            relevantRttMeasurementCount: 0,
            resultChanged: true,
            starPlanCount: 1,
            noRttTreePlanCount: 0,
            noRttMeshPlanCount: 0,
            weightedPlanCount: 0,
            weightedRoomGraphBuildCount: 0,
            weightedRoomGraphSparseFallbackCount: 0,
            incrementalPlanCount: 0,
            incrementalFallbackReasons: [],
            hysteresisHoldCount: 0
        });
        expect(cleanTopology.readMetrics().topologyUpdateCount).toBe(0);
        expect(statefulTopology.readMetrics().topologyUpdateCount).toBe(0);

        cleanPlanning.recordTopologyPlanningObservation(
            requirePlannedTopology(expected).planningObservation!,
            7
        );

        expect(cleanTopology.readMetrics()).toMatchObject({
            topologyUpdateCount: 1,
            updatesWithoutRttMeasurementCount: 1,
            starPlanCount: 1,
            topologyWorkComputeDurationMs: 7,
            topologyChangedCount: 1
        });
    });

    it('records the measured pure compute duration only after local reconciliation succeeds', async () => {
        const group = groupWithSessionsIn('active');
        const times = [10, 17];
        const topologyService = new RallarRtcTopologyService({
            rttReplanMinimumLayoutAgeMs: 15_000,
            now: () => 2_000,
            durationNowMs: () => times.shift() ?? 17
        });
        const service = createPlanningService({ group, topologyService });

        await expect(service.reconcileGroupTopology(group)).resolves.toMatchObject({
            action: 'planned'
        });

        expect(topologyService.readMetrics()).toMatchObject({
            topologyUpdateCount: 1,
            topologyWorkComputeDurationMs: 7
        });
    });

    it('holds topology planning while the group is FORMING', () => {
        const forming = groupWithSessionsIn('forming');
        const result = computeGroupTopologyFromAuthority(
            planningAuthority(forming),
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        );

        expect(requirePlannedTopology(result).snapshot.state).toBe('removed');
        expect(Object.values(requirePlannedTopology(result).snapshot.nextHopsBySessionId).flat()).toEqual([]);
    });

    it('reports a changed removed topology when forming sessions join its cleanup audience', () => {
        const forming = groupWithSessionsIn('forming');
        const beforePresence = {
            ...forming,
            activeSessions: [],
            onlineMemberCount: 0
        };
        const first = requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(beforePresence),
            undefined,
            { intent: 'membership-delta', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        ));
        expect(first.snapshot).toMatchObject({ state: 'removed', activeSessionIds: [] });

        const afterPresence = requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(forming),
            first.snapshot,
            { intent: 'membership-delta', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        ));
        expect(afterPresence.changed).toBe(true);
        expect(afterPresence.snapshot).toMatchObject({
            state: 'removed',
            activeSessionIds: ['session-a', 'session-b'],
            nextHopsBySessionId: { 'session-a': [], 'session-b': [] }
        });
    });

    it('keeps a removed topology unchanged when its cleanup audience is already complete', () => {
        const forming = groupWithSessionsIn('forming');
        const first = requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(forming),
            undefined,
            { intent: 'membership-delta', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        ));
        const noCurrentSessions = {
            ...forming,
            activeSessions: [],
            onlineMemberCount: 0
        };
        const unchanged = requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(noCurrentSessions),
            first.snapshot,
            { intent: 'membership-delta', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        ));

        expect(unchanged.changed).toBe(false);
        expect(unchanged.snapshot.activeSessionIds).toEqual(['session-a', 'session-b']);
    });

    it('drops a previously planned topology when the group returns to FORMING', () => {
        const active = groupWithSessionsIn('active');
        const planned = requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(active),
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        ));
        expect(planned.snapshot.state).not.toBe('removed');

        const forming = groupWithSessionsIn('forming');
        const held = computeGroupTopologyFromAuthority(
            planningAuthority(forming),
            planned.snapshot,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        );
        expect(requirePlannedTopology(held).snapshot.state).toBe('removed');
    });

    it('resolves every stage with no stored layout: removal for dormant and forming, a first plan everywhere else', () => {
        for (const lifecycleState of GROUP_LIFECYCLE_STATES) {
            const group = groupWithSessionsIn(lifecycleState);
            const result = requirePlannedTopology(computeGroupTopologyFromAuthority(
                planningAuthority(group),
                undefined,
                { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
            ));

            if (lifecycleState === 'dormant' || lifecycleState === 'forming') {
                expect(result.snapshot.state).toBe('removed');
                continue;
            }
            // Freeze is replacement suppression, never establishment
            // suppression: a dialing stage still produces its first layout.
            expect(result.snapshot.state).not.toBe('removed');
            expect(result.snapshot.activeSessionIds).toEqual(['session-a', 'session-b']);
        }
    });

    it('resolves every stage against an active stored layout to the 4b disposition table', () => {
        const seed = groupWithSessionsIn('active');
        const stored = requirePlannedTopology(
            computeGroupTopologyFromAuthority(
                planningAuthority(seed),
                undefined,
                { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
            )
        ).snapshot;
        const frozenStages: GroupLifecycleState[] = ['connecting', 'reconnecting'];
        for (const lifecycleState of GROUP_LIFECYCLE_STATES) {
            const group = groupWithSessionsIn(lifecycleState);
            const result = computeGroupTopologyFromAuthority(
                planningAuthority(group),
                stored,
                { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
            );

            if (frozenStages.includes(lifecycleState)) {
                expect(result).toEqual({ action: 'frozen', current: stored });
                continue;
            }
            const planned = requirePlannedTopology(result);
            if (lifecycleState === 'dormant' || lifecycleState === 'forming') {
                expect(planned.snapshot.state).toBe('removed');
                continue;
            }
            expect(planned.snapshot.state).not.toBe('removed');
        }
    });

    it('freezes automatic replanning of an active stored layout under commanded mode, but plans commanded work', () => {
        const group = groupWithSessionsIn('active');
        const stored = requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(group),
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        )).snapshot;

        const automatic = computeGroupTopologyFromAuthority(
            planningAuthority(group, 'commanded'),
            stored,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        );
        expect(automatic).toEqual({ action: 'frozen', current: stored });

        const commanded = computeGroupTopologyFromAuthority(
            planningAuthority(group, 'commanded'),
            stored,
            { intent: 'full-rebuild', origin: 'commanded', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        );
        expect(requirePlannedTopology(commanded).snapshot.state).not.toBe('removed');
    });

    it('fails automatic replanning closed on a corrupt policy, and C7: a departure does not move a commanded layout', () => {
        const group = groupWithSessionsIn('active');
        const stored = requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(group),
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        )).snapshot;

        expect(computeGroupTopologyFromAuthority(
            planningAuthority(group, 'corrupt'),
            stored,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        )).toEqual({ action: 'frozen', current: stored });

        // C7: presence expiry flows in as automatic membership-delta work; a
        // commanded group keeps its stored layout naming the departed session.
        const departed = {
            ...group,
            activeSessions: group.activeSessions.slice(0, 1),
            onlineMemberCount: 1
        };
        const afterDeparture = computeGroupTopologyFromAuthority(
            planningAuthority(departed, 'commanded'),
            stored,
            { intent: 'membership-delta', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        );
        expect(afterDeparture).toEqual({ action: 'frozen', current: stored });
    });

    it('freezes the local reconfigure path for a dialing stage', async () => {
        const group = groupWithSessionsIn('connecting');
        const topologyService = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 2_000 });
        const service = createPlanningService({ group, topologyService });
        const stored = requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(group),
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        )).snapshot;
        topologyService.observeCommittedTopologySnapshot(stored);

        const response = await service.reconfigureGroupTopology({
            groupRef: group.group,
            groupSnapshot: group,
            publisher: () => 1
        });

        expect(response.changed).toBe(false);
        expect(response.published).toBe(false);
        expect(response.snapshot).toEqual(topologyService.readSnapshot(group));
        // A frozen plan is a policy hold, not a publish attempt.
        expect(topologyService.readMetrics().topologyPlanFrozenCount).toBe(1);
        expect(topologyService.readMetrics().topologyPublishAttemptCount).toBe(0);
    });

    it('does not report a topology publication when the delivery owner reaches no session', async () => {
        const group = groupWithSessionsIn('active');
        const service = createPlanningService({ group });

        const response = await service.reconfigureGroupTopology({
            groupRef: group.group,
            groupSnapshot: group,
            publisher: () => 0
        });

        expect(response.published).toBe(false);
    });

    it('publishes a local topology under a fresh valid trace per publication', async () => {
        const traces = [...await readLocalPublicationTraces(), ...await readLocalPublicationTraces()];

        expect(traces).toHaveLength(2);
        expect(traces.flatMap(validateALTraceId)).toEqual([]);
        expect(traces[0]).not.toBe(traces[1]);
    });
});

describe('a draining session in the topology plan', () => {
    const ROOM_OF_FOUR = ['session-a', 'session-b', 'session-c', 'session-d'];

    function planActive(group: ReturnType<typeof createTopologyTestGroupSnapshot>) {
        return requirePlannedTopology(computeGroupTopologyFromAuthority(
            planningAuthority(group),
            undefined,
            { intent: 'full-rebuild', origin: 'automatic', reshape: UNGATED_RESHAPE, returningSessionIds: [] }
        )).snapshot;
    }

    it('plans a room of a, b, c and d with no place for the draining b', () => {
        const planned = planActive(toDrainingGroupSnapshot(groupWithSessionsIn('active', ROOM_OF_FOUR), 'session-b', 1_500));

        expect(planned.activeSessionIds).toEqual(['session-a', 'session-c', 'session-d']);
        expect(Object.keys(planned.nextHopsBySessionId).sort()).toEqual(['session-a', 'session-c', 'session-d']);
        expect(Object.values(planned.nextHopsBySessionId).flat()).not.toContain('session-b');
        expect(validateComputedTopologySnapshot(planned)).toEqual([]);
    });

    it('plans a room whose only session that is not draining is one session', () => {
        const planned = planActive(toDrainingGroupSnapshot(groupWithSessionsIn('active'), 'session-b', 1_500));

        expect(planned.activeSessionIds).toEqual(['session-a']);
        expect(planned.nextHopsBySessionId).toEqual({ 'session-a': [] });
        expect(validateComputedTopologySnapshot(planned)).toEqual([]);
    });

    it('leaves the draining session out of a local reconfigure', async () => {
        const group = toDrainingGroupSnapshot(groupWithSessionsIn('active', ROOM_OF_FOUR), 'session-b', 1_500);

        const response = await createPlanningService({ group }).reconfigureGroupTopology({
            groupRef: group.group,
            groupSnapshot: group,
            publish: false
        });

        expect(response.snapshot.activeSessionIds).toEqual(['session-a', 'session-c', 'session-d']);
        expect(Object.values(response.snapshot.nextHopsBySessionId).flat()).not.toContain('session-b');
    });

    it('keeps the draining session in the cleanup audience of a removal', () => {
        const group = toDrainingGroupSnapshot(groupWithSessionsIn('dormant', ROOM_OF_FOUR), 'session-b', 1_500);

        const removed = planActive(group);

        expect(removed.state).toBe('removed');
        expect(removed.activeSessionIds).toEqual(ROOM_OF_FOUR);
    });
});

async function readLocalPublicationTraces(): Promise<readonly string[]> {
    const traces: string[] = [];
    const group = groupWithSessionsIn('active');
    await createPlanningService({ group }).reconfigureGroupTopology({
        groupRef: group.group,
        groupSnapshot: group,
        publisher: (page) => {
            traces.push(page.id.traceId);
            return 1;
        }
    });
    return traces;
}

function groupWithSessionsIn(
    lifecycleState: GroupLifecycleState,
    sessionIds: readonly string[] = ['session-a', 'session-b']
): ReturnType<typeof createTopologyTestGroupSnapshot> {
    const base = createTopologyTestGroupSnapshot();
    const sessions = sessionIds.map((sessionId) => ({
        ...createTopologyTestGroupRef(),
        principalId: sessionId,
        sessionId,
        generationId: `generation-${sessionId}`,
        connectionGenerationId: `ws-generation-${sessionId}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        status: 'active' as const,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1_999,
        expiresAtEpochMs: 60_000,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    }));
    return {
        ...base,
        group: { ...base.group, lifecycleState, formationEpoch: 1 },
        activeSessions: sessions,
        onlineMemberCount: sessions.length
    };
}

function planningAuthority(
    group: ReturnType<typeof createTopologyTestGroupSnapshot>,
    replanning: GroupTopologyReplanningRead = 'auto'
) {
    return {
        group,
        config: resolveGroupTopologyConfig({}),
        kindHysteresisWidths: { meshExitWidth: 4, treeExitWidth: 0 },
        rttReportingDegreeLimit: 5,
        rttMeasurements: [],
        deadLinkReports: [],
        rttReplanMinimumLayoutAgeMs: 15_000,
        replanning,
        reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
        nowEpochMs: 2_000
    };
}

function createPlanningService(input: {
    group: ReturnType<typeof createTopologyTestGroupSnapshot>;
    config?: ReturnType<typeof resolveGroupTopologyConfig>;
    topologyService?: RallarRtcTopologyService;
    readLifecyclePolicy?: (ref: GroupRef) => Promise<GroupLifecyclePolicyRead>;
}): GroupTopologyPlanningService {
    const topologyService = input.topologyService ?? new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 2_000 });
    return new GroupTopologyPlanningService({
        findGroupSnapshotByRef: async () => input.group,
        readCurrentGroupSnapshot: async () => input.group,
        readDeadLinkReports: async () => [],
        readRttMeasurements: async () => [],
        topologyMode: 'local',
        queryService: {
            readConfig: async () => input.config ?? resolveGroupTopologyConfig({}),
            readResolvedTopologyConfig: async () => input.config ?? resolveGroupTopologyConfig({})
        },
        topologyService,
        readLifecyclePolicy: input.readLifecyclePolicy
    });
}
