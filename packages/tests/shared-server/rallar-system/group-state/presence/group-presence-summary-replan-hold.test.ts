import { describe, expect, it } from 'vitest';
import type { GroupStateTestService } from '../group-state-test-runtime.ts';

import { AppOutboxType } from '@shared-server/rallar-system/app-outbox/app-outbox-type.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import type {
    GroupPresenceSummaryComputedWork
} from '@shared-server/rallar-system/group-state/presence/group-presence-summary-effects.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import {
    RTC_TOPOLOGY_SNAPSHOTS_NAMESPACE,
    RtcTopologySnapshotRepository
} from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import { resolveTopologyPlanAction } from '@shared-server/rallar-system/topology/planning/resolve-topology-plan-action.ts';
import {
    computeCoalescedRtcTopologyGroupRevisionWork,
    toTopologyWorkOrigin
} from '@shared-server/rallar-system/topology/replay/work/rtc-topology-coalesced-group-revision-work.ts';
import { readRtcTopologyWorkEnvelope } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-work-codec.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import { resolveGroupLifecyclePolicyPreset } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import type { GroupLifecyclePolicy, GroupLifecycleState } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupEvent, GroupRef } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import type { GroupPresenceSummaryWorkData } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import { createAcceptedLayoutRow, createRelayAcceptedLayoutRow, groupRef, SCOPE } from '../mutation/group-mutation-test-runtime.ts';
import {
    convergeSummaryForTest,
    createService,
    decodeGroupStateDeltaRow,
    readSummaryWork,
    toSummaryExpansion
} from './group-presence-test-runtime.ts';

const BASE_EPOCH_MS = Date.now();
const PLANNED_IDENTITY: GroupLayoutIdentity = { groupRevision: 1, presenceRevision: 1, version: 1, state: 'active' };
const MATCH = resolveGroupLifecyclePolicyPreset('match');

interface HoldScenario {
    readonly groupId: string;
    readonly policy: GroupLifecyclePolicy;
    readonly lifecycleState: GroupLifecycleState;
    /** Passed once the group expires, for the inactive case; the summary runs at BASE_EPOCH_MS + 1 000. */
    readonly expiresAtEpochMs?: number;
    readonly plannedLayout: 'active' | 'absent' | 'corrupt';
    /** The layout's time; absent, that of the summary. */
    readonly plannedAtEpochMs?: number;
    /** A capacity the seeded roster fills, with the owner's session connected too; absent leaves the group unbounded. */
    readonly fullAtMaxMembers?: number;
    /**
     * What Bob's session does after it connects, and so which event the summary runs for: it drains; it drains and
     * then disconnects; or it drains, that drain's summary is stored, and then Alice connects. Absent, the summary runs
     * for Bob's connect.
     */
    readonly afterConnect?: 'drain' | 'drain-then-disconnect' | 'drain-summarized-then-join';
    /** False when Bob's session is a leaf of the accepted layout, so its drain writes nothing; absent, it relays. */
    readonly bobRelays?: false;
}

const SUMMARIZED_EVENT_TYPE = {
    none: 'session-connected',
    drain: 'session-draining',
    'drain-then-disconnect': 'session-disconnected',
    'drain-summarized-then-join': 'session-connected'
} as const;

interface ServerReplanWindow {
    readonly recomputeDebounceMs: number;
    readonly recomputeMaxWaitMs: number;
}

const SERVER_WINDOW: ServerReplanWindow = { recomputeDebounceMs: 500, recomputeMaxWaitMs: 2_000 };

interface SeededScenario {
    readonly runtime: GroupBarrierRepository;
    readonly queueBox: InMemoryQueueBox;
    readonly ref: GroupRef;
    readonly command: GroupPresenceSummaryWorkData;
}

describe('group presence summary replan hold', () => {
    it('holds the automatic replan of an active commanded group that runs on its planned layout', async () => {
        const seeded = await seedScenario({
            groupId: 'held-commanded',
            policy: MATCH,
            lifecycleState: 'active',
            plannedLayout: 'active'
        });

        expect((await readComputedSummary(seeded)).topologyReplan).toEqual({ decision: 'held-by-policy' });
    });

    it.each(
        [
            [
                'an auto policy',
                { policy: resolveGroupLifecyclePolicyPreset('optimistic'), lifecycleState: 'active', plannedLayout: 'active' }
            ],
            ['a commanded group still forming', { policy: MATCH, lifecycleState: 'forming', plannedLayout: 'absent' }],
            ['a commanded group with no planned layout', { policy: MATCH, lifecycleState: 'active', plannedLayout: 'absent' }],
            [
                'an expired commanded group, which must publish its removal',
                { policy: MATCH, lifecycleState: 'active', plannedLayout: 'active', expiresAtEpochMs: BASE_EPOCH_MS + 500 }
            ],
            [
                'a corrupt planned row, which the planner reports itself',
                { policy: MATCH, lifecycleState: 'active', plannedLayout: 'corrupt' }
            ]
        ] as const
    )('enqueues the replan for %s', async (name, scenario) => {
        const seeded = await seedScenario({ groupId: `enqueued-${name.replaceAll(/[^a-z]+/g, '-')}`, ...scenario });

        expect((await readComputedSummary(seeded)).topologyReplan.decision).toBe('enqueue');
    });

    it('keeps merging a held delta into the commanded row already queued', async () => {
        const seeded = await seedScenario({
            groupId: 'merged-into-commanded-head',
            policy: MATCH,
            lifecycleState: 'active',
            plannedLayout: 'active'
        });
        const before = await readComputedSummary(seeded);
        expect(before.topologyReplan).toEqual({ decision: 'held-by-policy' });
        const commandedHead = computeCoalescedRtcTopologyGroupRevisionWork({
            traceId: 'trace-group-presence-summary-replan-hold',
            aggregateRef: seeded.ref,
            groupSnapshot: before.snapshot,
            requestedAtEpochMs: BASE_EPOCH_MS,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            timing: { window: { debounceMs: 500, maxWaitMs: 5_000 }, replanNotBeforeEpochMs: null, expectedMembersArrived: false, sessionDrainStarted: false },
            senderId: 'reconfigure',
            origin: 'commanded',
            previousEntry: null
        });
        await seeded.queueBox.enqueue(commandedHead.entryWrite.entry);

        const merged = await readComputedSummary(seeded);

        expect(merged.topologyReplan.decision).toBe('enqueue');
        if (merged.topologyReplan.decision !== 'enqueue') {
            throw new Error('unreachable');
        }
        expect(merged.topologyReplan.work.expectedEntry?.key).toEqual(commandedHead.entryWrite.entry.key);
    });

    it('bounds an auto group\'s merge into a pending replan by the server maximum wait', async () => {
        const seeded = await seedScenario({
            groupId: 'bounded-auto-merge',
            policy: resolveGroupLifecyclePolicyPreset('optimistic'),
            lifecycleState: 'active',
            plannedLayout: 'absent'
        });
        const before = await readComputedSummary(seeded, SERVER_WINDOW);
        // A head whose series opened 4 s before the summary and whose due time still lies ahead of it.
        const pendingHead = computeCoalescedRtcTopologyGroupRevisionWork({
            traceId: 'trace-group-presence-summary-replan-hold',
            aggregateRef: seeded.ref,
            groupSnapshot: before.snapshot,
            requestedAtEpochMs: BASE_EPOCH_MS - 3_000,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            timing: {
                window: { debounceMs: 4_500, maxWaitMs: 60_000 },
                replanNotBeforeEpochMs: null,
                expectedMembersArrived: false,
                sessionDrainStarted: false
            },
            senderId: 'summary-worker',
            origin: 'automatic',
            previousEntry: null
        });
        await seeded.queueBox.enqueue(pendingHead.entryWrite.entry);

        const merged = await readComputedSummary(seeded, SERVER_WINDOW);

        if (merged.topologyReplan.decision !== 'enqueue') {
            throw new Error('Expected the auto group to enqueue its replan');
        }
        expect(merged.topologyReplan.work.expectedEntry?.key).toEqual(pendingHead.entryWrite.entry.key);
        expect(merged.topologyReplan.work.entryWrite.entry.status).toBe(EntityStatus.NEW);
        expect(merged.topologyReplan.work.entryWrite.entry.dequeueAudit.nextTs).toBeUndefined();
    });

    it.each(
        [
            ['makes the replan due at once when the present members fill the group\'s capacity', 2, EntityStatus.NEW],
            ['keeps the debounce while the group has no expected member count', undefined, EntityStatus.RETRY]
        ] as const
    )('%s', async (name, fullAtMaxMembers, status) => {
        const seeded = await seedScenario({
            groupId: `expected-count-${fullAtMaxMembers ?? 'unbounded'}`,
            policy: resolveGroupLifecyclePolicyPreset('optimistic'),
            lifecycleState: 'active',
            plannedLayout: 'absent',
            ...(fullAtMaxMembers === undefined ? {} : { fullAtMaxMembers })
        });

        const computed = await readComputedSummary(seeded, SERVER_WINDOW);

        if (computed.topologyReplan.decision !== 'enqueue') {
            throw new Error(`Expected the auto group to enqueue its replan: ${name}`);
        }
        expect(computed.snapshot.onlineMemberCount).toBe(fullAtMaxMembers ?? 1);
        expect(computed.topologyReplan.work.entryWrite.entry.status).toBe(status);
    });

    it.each(
        [
            { change: 'join', ahead: 'an hour', plannedAtEpochMs: BASE_EPOCH_MS + 3_601_000, dueAtEpochMs: undefined },
            { change: 'leave', ahead: 'an hour', plannedAtEpochMs: BASE_EPOCH_MS + 3_601_000, dueAtEpochMs: undefined },
            { change: 'join', ahead: 'two seconds', plannedAtEpochMs: BASE_EPOCH_MS + 3_000, dueAtEpochMs: undefined },
            { change: 'join', ahead: 'a second', plannedAtEpochMs: BASE_EPOCH_MS + 2_000, dueAtEpochMs: BASE_EPOCH_MS + 3_000 }
        ] as const
    )('plans a $change at the layout\'s minimum age at most when the layout has a time $ahead ahead', async ({ change, plannedAtEpochMs, dueAtEpochMs }) => {
        const seeded = await seedScenario({
            groupId: `layout-ahead-${change}-${plannedAtEpochMs - BASE_EPOCH_MS}`,
            policy: resolveGroupLifecyclePolicyPreset('optimistic'),
            lifecycleState: 'active',
            plannedLayout: 'active',
            plannedAtEpochMs,
            ...(change === 'leave' ? { afterConnect: 'drain-then-disconnect' } : {})
        });

        const computed = await readComputedSummary(seeded);

        if (computed.topologyReplan.decision !== 'enqueue') {
            throw new Error('Expected the change to enqueue its replan');
        }
        expect(computed.topologyReplan.work.entryWrite.entry.dequeueAudit.nextTs?.epochMilliseconds).toBe(dueAtEpochMs);
    });

    it('carries the drain to the members in the delta and makes the replan due at once', async () => {
        const seeded = await seedScenario({
            groupId: 'drain-started',
            policy: resolveGroupLifecyclePolicyPreset('optimistic'),
            lifecycleState: 'active',
            plannedLayout: 'absent',
            afterConnect: 'drain'
        });

        const computed = await readComputedSummary(seeded, SERVER_WINDOW);

        if (computed.topologyReplan.decision !== 'enqueue') {
            throw new Error('Expected the drain to enqueue its replan');
        }
        expect(seeded.command.event.eventType).toBe('session-draining');
        expect(computed.snapshot.activeSessions.map((session) => session.drainingAtEpochMs !== null)).toEqual([true]);
        const delta = decodeGroupStateDeltaRow(computed.downstreamOutboxWrites[0]?.entry);
        expect(delta.sessions.map(({ sessionId, drainingAtEpochMs }) => ({ sessionId, drainingAtEpochMs }))).toEqual([
            { sessionId: 'drain-started-bob-session', drainingAtEpochMs: seeded.command.event.occurredAtEpochMs }
        ]);
        expect(computed.topologyReplan.work.entryWrite.entry.status).toBe(EntityStatus.NEW);
    });

    it('keeps the debounce for a later change while the session was already draining in the stored summary', async () => {
        const seeded = await seedScenario({
            groupId: 'drain-already-summarized',
            policy: resolveGroupLifecyclePolicyPreset('optimistic'),
            lifecycleState: 'active',
            plannedLayout: 'absent',
            afterConnect: 'drain-summarized-then-join'
        });

        const computed = await readComputedSummary(seeded, SERVER_WINDOW);

        if (computed.topologyReplan.decision !== 'enqueue') {
            throw new Error('Expected the join to enqueue its replan');
        }
        expect(seeded.command.event.eventType).toBe('session-connected');
        expect(computed.snapshot.activeSessions.map(({ sessionId, drainingAtEpochMs }) => ({
            sessionId,
            draining: drainingAtEpochMs !== null
        }))).toEqual(expect.arrayContaining([
            { sessionId: 'drain-already-summarized-bob-session', draining: true },
            { sessionId: 'drain-already-summarized-alice-session', draining: false }
        ]));
        expect(computed.topologyReplan.work.entryWrite.entry.status).toBe(EntityStatus.RETRY);
    });

    // Ruling 6: a drain's re-plan is commanded work, so a room that holds automatic re-plans still moves its relay out.
    it('passes a commanded group\'s hold with a drain, as commanded work the planner plans', async () => {
        const seeded = await seedScenario({
            groupId: 'drain-passes-hold',
            policy: MATCH,
            lifecycleState: 'active',
            plannedLayout: 'active',
            afterConnect: 'drain'
        });

        const computed = await readComputedSummary(seeded);

        if (computed.topologyReplan.decision !== 'enqueue') {
            throw new Error('Expected the drain to pass the commanded group\'s hold');
        }
        const work = readRtcTopologyWorkEnvelope(
            decodePersistedALMessage(computed.topologyReplan.work.entryWrite.entry.resource),
            AppOutboxType.RTC_TOPOLOGY_RECOMPUTE
        ).data;
        expect(toTopologyWorkOrigin(work)).toBe('commanded');
        expect(resolveTopologyPlanAction({
            lifecycleState: 'active',
            replanning: 'commanded',
            workOrigin: toTopologyWorkOrigin(work),
            previous: plannedSnapshot(seeded.ref)
        })).toBe('plan');
    });

    // Ruling 8 of 2026-12-02: a leaf's drain writes nothing, so it never passes a commanded room's hold.
    it('writes nothing for the drain of a leaf in a commanded group, so nothing passes its hold', async () => {
        const runtime = new GroupBarrierRepository();
        const { ref } = await seedScenarioGroup(runtime, {
            groupId: 'leaf-drain-held',
            policy: MATCH,
            lifecycleState: 'active',
            plannedLayout: 'active',
            afterConnect: 'drain',
            bobRelays: false
        });

        const repository = createTestGroupStateRepository(runtime);
        expect((await repository.listEvents(ref)).map((event) => event.eventType)).not.toContain('session-draining');
        expect((await repository.findPresenceSession({ ...ref, sessionId: 'leaf-drain-held-bob-session' }))?.drainingAtEpochMs)
            .toBeNull();
    });

    it('still holds the departure that follows a drain in a commanded group', async () => {
        const seeded = await seedScenario({
            groupId: 'departure-after-drain-held',
            policy: MATCH,
            lifecycleState: 'active',
            plannedLayout: 'active',
            afterConnect: 'drain-then-disconnect'
        });

        expect(seeded.command.event.eventType).toBe('session-disconnected');
        expect((await readComputedSummary(seeded)).topologyReplan).toEqual({ decision: 'held-by-policy' });
    });
});

async function seedScenario(input: HoldScenario): Promise<SeededScenario> {
    const runtime = new GroupBarrierRepository();
    const { service, ref } = await seedScenarioGroup(runtime, input);
    const repository = createTestGroupStateRepository(runtime);
    const stored = await repository.findGroupEntry(ref);
    if (!stored) {
        throw new Error(`Missing group: ${input.groupId}`);
    }
    // The stage and layout facts are written directly: the scenarios are about the
    // gate over those facts, not about the transitions that reach them.
    await repository.putGroup({
        ...stored.value,
        lifecycleState: input.lifecycleState,
        acceptedLayoutIdentity: PLANNED_IDENTITY,
        expiresAtEpochMs: input.expiresAtEpochMs ?? stored.value.expiresAtEpochMs,
        maxMembers: input.fullAtMaxMembers ?? stored.value.maxMembers
    });
    await seedPlannedLayout(runtime, ref, input);
    if (input.afterConnect === 'drain-summarized-then-join') {
        await convergeSummaryForTest({
            work: createSummaryWork(runtime, new InMemoryQueueBox()),
            runtime,
            ref,
            commandId: `${input.groupId}-drain-summary`,
            nowEpochMs: BASE_EPOCH_MS + 1_000
        });
        await connectAlice(service, input.groupId);
    }
    const summarizedEventType = SUMMARIZED_EVENT_TYPE[input.afterConnect ?? 'none'];
    const event = (await repository.listEvents(ref)).findLast(
        (candidate: GroupEvent) => candidate.eventType === summarizedEventType
    );
    if (!event) {
        throw new Error(`Missing ${summarizedEventType} event: ${input.groupId}`);
    }
    return {
        runtime,
        queueBox: new InMemoryQueueBox(),
        ref,
        command: {
            effectKind: 'group-presence-summary',
            aggregateRef: ref,
            commandId: `${input.groupId}-command`,
            createdAtEpochMs: event.occurredAtEpochMs,
            expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            acceptedCausalRevision: event.causalRevision,
            event
        }
    };
}

interface SeededScenarioGroup {
    readonly service: GroupStateTestService;
    readonly ref: GroupRef;
}

/** The scenario's group, created under its policy, with Bob's session connected and its after-connect steps run. */
async function seedScenarioGroup(runtime: GroupBarrierRepository, input: HoldScenario): Promise<SeededScenarioGroup> {
    // Only a relay may drain (ruling 8), so Bob's session relays in the accepted layout unless the scenario says not.
    const bobSessionId = `${input.groupId}-bob-session`;
    const service = createService({
        runtimeRepository: runtime,
        nowEpochMs: BASE_EPOCH_MS,
        attemptCount: 1,
        injectedRandomId: undefined,
        timing: undefined,
        readAcceptedLayoutRow: async (ref) =>
            input.bobRelays === false
                ? createAcceptedLayoutRow(ref, { [bobSessionId]: ['upstream-session'], 'upstream-session': [bobSessionId] })
                : createRelayAcceptedLayoutRow(ref, bobSessionId)
    });
    await service.createGroup(SCOPE, {
        groupId: input.groupId,
        displayName: input.groupId,
        kind: 'room',
        joinMode: 'open',
        createdByPrincipalId: 'alice',
        requestId: `seed-${input.groupId}`,
        lifecyclePolicy: input.policy
    });
    await seedScenarioPresence(service, input);
    return { service, ref: groupRef(input.groupId) };
}

async function seedPlannedLayout(
    runtime: GroupBarrierRepository,
    ref: GroupRef,
    { plannedLayout, plannedAtEpochMs }: HoldScenario
): Promise<void> {
    if (plannedLayout === 'active') {
        await new RtcTopologySnapshotRepository(runtime).commitSnapshot({ candidate: plannedSnapshot(ref, plannedAtEpochMs) });
    }
    if (plannedLayout === 'corrupt') {
        await runtime.upsert(
            {
                namespace: RTC_TOPOLOGY_SNAPSHOTS_NAMESPACE,
                key: groupStateGroupStorageKey(ref),
                value: JSON.stringify({ broken: true }),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );
    }
}

async function readComputedSummary(
    seeded: SeededScenario,
    window: ServerReplanWindow = { recomputeDebounceMs: 0, recomputeMaxWaitMs: 0 }
): Promise<GroupPresenceSummaryComputedWork> {
    const work = createSummaryWork(seeded.runtime, seeded.queueBox, window);
    const read = await readSummaryWork(work, seeded.command, BASE_EPOCH_MS + 1_000);
    const expansion = toSummaryExpansion(seeded.command, read);
    const computed = work.compute(expansion);
    expect(work.validate(expansion, computed)).toEqual([]);
    return computed;
}

function createSummaryWork(
    runtime: GroupBarrierRepository,
    queueBox: InMemoryQueueBox,
    window: ServerReplanWindow = { recomputeDebounceMs: 0, recomputeMaxWaitMs: 0 }
): GroupPresenceSummaryWork {
    return new GroupPresenceSummaryWork({
        outboxQueueReader: new OutboxQueueReader(queueBox),
        ...window,
        runtimeRepository: runtime,
        now: () => BASE_EPOCH_MS + 1_000,
        serviceId: 'summary-worker',
        senderPeerId: 'ws-server'
    });
}

function plannedSnapshot(ref: GroupRef, updatedAtEpochMs = BASE_EPOCH_MS): RallarOverlayTopologySnapshot {
    return {
        sourceGroupStateCausalRevision: {
            groupRevision: PLANNED_IDENTITY.groupRevision,
            presenceRevision: PLANNED_IDENTITY.presenceRevision
        },
        state: 'active',
        overlayId: toScopedOverlayId(ref),
        groupRef: ref,
        name: `${ref.groupId}-overlay`,
        topology: 'tree',
        activeSessionIds: [],
        nextHopsBySessionId: {},
        degreeLimit: 2,
        version: PLANNED_IDENTITY.version,
        createdByClientId: 'replan-hold-test',
        createdAtEpochMs: BASE_EPOCH_MS,
        updatedAtEpochMs
    };
}

async function seedScenarioPresence(service: GroupStateTestService, input: HoldScenario): Promise<void> {
    await service.upsertMember(SCOPE, input.groupId, 'bob', {
        status: 'active',
        actorPrincipalId: 'alice',
        requestId: `activate-${input.groupId}-bob`
    });
    await service.connectPresenceSession(SCOPE, input.groupId, `${input.groupId}-bob-session`, {
        principalId: 'bob',
        generationId: `${input.groupId}-bob-generation`,
        publicationKey: null,
        connectionGenerationId: `${input.groupId}-bob-ws-generation`,
        actorPrincipalId: 'bob',
        expiresAtEpochMs: BASE_EPOCH_MS + 60_000,
        requestId: `connect-${input.groupId}-bob`
    });
    if (input.afterConnect !== undefined) {
        await service.drainPresenceSession(SCOPE, input.groupId, `${input.groupId}-bob-session`, {
            principalId: 'bob',
            generationId: `${input.groupId}-bob-generation`,
            actorPrincipalId: 'bob',
            requestId: `drain-${input.groupId}-bob`
        });
    }
    if (input.afterConnect === 'drain-then-disconnect') {
        await service.disconnectPresenceSession(SCOPE, input.groupId, `${input.groupId}-bob-session`, {
            principalId: 'bob',
            generationId: `${input.groupId}-bob-generation`,
            connectionGenerationId: `${input.groupId}-bob-ws-generation`,
            disconnectedAtEpochMs: BASE_EPOCH_MS,
            actorPrincipalId: 'bob',
            requestId: `disconnect-${input.groupId}-bob`
        });
    }
    if (input.fullAtMaxMembers !== undefined) {
        await connectAlice(service, input.groupId);
    }
}

async function connectAlice(service: GroupStateTestService, groupId: string): Promise<void> {
    await service.connectPresenceSession(SCOPE, groupId, `${groupId}-alice-session`, {
        principalId: 'alice',
        generationId: `${groupId}-alice-generation`,
        publicationKey: null,
        connectionGenerationId: `${groupId}-alice-ws-generation`,
        actorPrincipalId: 'alice',
        expiresAtEpochMs: BASE_EPOCH_MS + 60_000,
        requestId: `connect-${groupId}-alice`
    });
}
