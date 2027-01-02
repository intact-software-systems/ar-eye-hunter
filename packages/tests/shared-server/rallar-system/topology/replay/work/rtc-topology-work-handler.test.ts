import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { VivaldiNodeData } from '@shared-graph/graph/vivaldi.ts';
import { AppOutboxType } from '@shared-server/rallar-system/app-outbox/app-outbox-type.ts';
import { COALESCED_APP_OUTBOX_WORK_FIELD, type ComputedCoalescedAppOutboxWork } from '@shared-server/rallar-system/app-outbox/coalesced-app-outbox-work.ts';
import type { GroupSystemCommandSubmission } from '@shared-server/rallar-system/group-state/inbox/group-system-command-submission.ts';
import type { GroupPresenceSummaryComputed } from '@shared-server/rallar-system/group-state/presence/compute-group-presence-summary.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import {
    decodeJsonWireText,
    type JsonWireObject,
    type JsonWireValue
} from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { toRtcRttMutationReceiptId, toRtcRttTopologyOutboxId } from '@shared-server/rallar-system/rtc-rtt/mutation/rtc-rtt-mutation-identifiers.ts';
import { RtcRttRefinementGate } from '@shared-server/rallar-system/rtc-rtt/topic/rtc-rtt-refinement-gate.ts';
import { RtcRttRefinementService } from '@shared-server/rallar-system/rtc-rtt/topic/rtc-rtt-refinement-service.ts';
import { resolveGroupTopologyConfig } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import {
    computeRtcTopologyOutboxInsert,
    computeRtcTopologyReshapeDueEntry,
    type ComputedRtcTopologyOutbox
} from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-entry.ts';
import { RtcTopologyExecutionRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-execution-repository.ts';
import { RtcTopologySnapshotRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import { RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE } from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import {
    computeRtcTopologyReshapeGateWrite,
    RTC_TOPOLOGY_RESHAPE_GATES_NAMESPACE
} from '@shared-server/rallar-system/topology/persistence/stored-topology-reshape-gate.ts';
import { toTopologyReshapeBounds } from '@shared-server/rallar-system/topology/planning/reshape-gate/to-topology-reshape-bounds.ts';
import { RtcTopologyReconnectHydrator } from '@shared-server/rallar-system/topology/replay/hydration/rtc-topology-reconnect-hydrator.ts';
import { createRtcTopologyWorkHandler } from '@shared-server/rallar-system/topology/replay/work/create-rtc-topology-work-handler.ts';
import {
    readRtcTopologyWorkEnvelope,
    toRtcTopologyExecutionId
} from '@shared-server/rallar-system/topology/replay/work/rtc-topology-work-codec.ts';
import { createGroupTopologyRuntimeOwners } from '@shared-server/rallar-system/topology/runtime/create-group-topology-runtime-owners.ts';
import { RallarRtcTopologyService } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { createDefaultGroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import { toCanonicalGroupTopologyConfigPatch } from '@shared/api/group-topology-config-canonical.ts';
import type {
    AuditStamp,
    GroupPresenceSummary,
    GroupRef,
    GroupSnapshot,
    GroupStateCausalRevision
} from '@shared/api/group-types.ts';
import {
    EntityStatus,
    InMemoryQueueBox,
    type ALMessage
} from '@shared/mod.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import type { GroupPresenceSummaryWorkData } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import { NotReadyException } from '@shared/queuebox/resource-inbox/not-ready-exception.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createTestGroup } from '../../../../../create-test-group.ts';
import { decodeSentALMessage } from '../../../../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { assembleStateSnapshotMessages } from '../../../../../shared/state-snapshot-test-fixture.ts';
import { attachTestWebSocket } from '../../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../../shared/websocket/test-web-socket.ts';
import { FakeRuntimeStateRepository } from '../../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createAppInboxTestDatabase } from '../../../app-inbox/test-support/app-inbox-test-database.ts';
import { GroupBarrierRepository } from '../../../group-state/group-barrier-repository.ts';
import { groupRef, SCOPE } from '../../../group-state/mutation/group-mutation-test-runtime.ts';
import {
    createService,
    readSummaryWork,
    toSummaryExpansion
} from '../../../group-state/presence/group-presence-test-runtime.ts';

interface EnqueueAndReserveRttInput {
    readonly queue: InMemoryQueueBox;
    readonly outboxQueueReader: OutboxQueueReader;
    readonly group: GroupSnapshot;
    readonly version: number;
}

interface ComputeLatestPresenceTopologyWorkInput {
    readonly worker: GroupPresenceSummaryWork;
    readonly repository: ReturnType<typeof createTestGroupStateRepository>;
    readonly ref: GroupRef;
    readonly nowEpochMs: number;
}

interface LatestPresenceTopologyWork {
    readonly work: ComputedCoalescedAppOutboxWork;
    readonly summaryOutcome: GroupPresenceSummaryComputed['outcome'];
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('RTC topology APP_OUTBOX work', () => {
    it('refreshes a persisted forming removal audience through automatic presence work and reconnect hydration', async () => {
        const nowEpochMs = Date.now();
        const runtime = new GroupBarrierRepository();
        const groupService = createService({ runtimeRepository: runtime, nowEpochMs, attemptCount: 1, injectedRandomId: undefined, timing: undefined });
        const ref = groupRef('forming-removal-audience');
        const groupRepository = createTestGroupStateRepository(runtime);
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        const summaryWorker = new GroupPresenceSummaryWork({
            outboxQueueReader,
            recomputeDebounceMs: 0,
            recomputeMaxWaitMs: 0,
            runtimeRepository: runtime,
            now: () => nowEpochMs,
            serviceId: 'summary-worker',
            senderPeerId: 'ws-server'
        });
        const snapshots = new RtcTopologySnapshotRepository(runtime);
        const readGroup = async (groupRef: GroupRef) => await groupRepository.readSnapshot(groupRef);
        const planning = createGroupTopologyRuntimeOwners({
            findGroupSnapshotByRef: readGroup,
            readCurrentGroupSnapshot: readGroup,
            readDeadLinkReports: async () => [],
            readRttMeasurements: () => [],
            topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => nowEpochMs }),
            topologySnapshotRepository: snapshots
        }).planning;
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => nowEpochMs,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, { replace: async (entry) => entry }, {
                runtimeRepository: runtime
            }),
            topologyPlanning: planning,
            executionRepository: new RtcTopologyExecutionRepository(runtime)
        });
        const lifecyclePolicy = { ...createDefaultGroupLifecyclePolicy(), formation: 'phased' as const };
        await groupService.createGroup(SCOPE, {
            groupId: ref.groupId,
            displayName: ref.groupId,
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: 'alice',
            lifecyclePolicy,
            requestId: 'create-forming-removal-audience'
        });

        const initial = await computeLatestPresenceTopologyWork({
            worker: summaryWorker,
            repository: groupRepository,
            ref,
            nowEpochMs
        });
        expect(initial.work.operation).toBe('insert');
        await queue.enqueueIfAbsent(initial.work.entryWrite.entry);
        const initialEntry = await reserveOnlyTopologyWork(queue);
        await handler.onMessage(decodePersistedALMessage(initialEntry.resource), initialEntry);
        expect(await snapshots.findSnapshot(ref)).toMatchObject({ state: 'removed', activeSessionIds: [] });

        await groupService.upsertMember(SCOPE, ref.groupId, 'bob', {
            status: 'active',
            actorPrincipalId: 'alice',
            requestId: 'join-bob'
        });
        await groupService.connectPresenceSession(SCOPE, ref.groupId, 'session-alice', {
            principalId: 'alice',
            generationId: 'presence-alice',
            publicationKey: null,
            connectionGenerationId: 'ws-presence-alice',
            actorPrincipalId: 'alice',
            expiresAtEpochMs: nowEpochMs + 60_000,
            requestId: 'connect-alice'
        });
        await groupService.connectPresenceSession(SCOPE, ref.groupId, 'session-bob', {
            principalId: 'bob',
            generationId: 'presence-bob',
            publicationKey: null,
            connectionGenerationId: 'ws-presence-bob',
            actorPrincipalId: 'bob',
            expiresAtEpochMs: nowEpochMs + 60_000,
            requestId: 'connect-bob'
        });
        const next = await computeLatestPresenceTopologyWork({
            worker: summaryWorker,
            repository: groupRepository,
            ref,
            nowEpochMs
        });
        expect(next.summaryOutcome).toBe('write');
        expect((await readGroup(ref))?.activeSessions.map((session) => session.sessionId)).toEqual([
            'session-alice',
            'session-bob'
        ]);
        expect(next.work.operation).toBe('replace-finished');
        if (!next.work.expectedEntry) {
            throw new Error('Expected the finished automatic work row');
        }
        expect(await queue.replaceIfObserved(next.work.expectedEntry, next.work.entryWrite.entry)).not.toBeNull();
        const nextEntry = await reserveOnlyTopologyWork(queue);
        await handler.onMessage(decodePersistedALMessage(nextEntry.resource), nextEntry);
        // The publication the work writes carries the trace of the reserved work row's envelope.
        const nextMessage = decodePersistedALMessage(nextEntry.resource);
        const nextWorkId = toRtcTopologyExecutionId(
            readRtcTopologyWorkEnvelope(nextMessage, AppOutboxType.RTC_TOPOLOGY_RECOMPUTE),
            nextMessage.id.ts
        );
        const claimed = await new RtcTopologyExecutionRepository(runtime).readTopologyMutation(ref, nextWorkId);
        expect(claimed.publicationClaim?.publication.traceId).toBe(nextMessage.id.traceId);

        const persisted = await snapshots.findSnapshot(ref);
        vi.stubGlobal('WebSocket', TestWebSocket);
        const socket = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://forming-removal-audience');
        const connection = new ConnectionContext({
            id: 'session-alice',
            socket: native,
            generationId: 'socket-alice',
            generationStartedAtEpochMs: nowEpochMs
        });
        attachTestWebSocket(socket, connection);
        native.open();
        const hydrator = new RtcTopologyReconnectHydrator({
            socket,
            topologies: snapshots,
            acceptedTopologies: new RtcTopologySnapshotRepository(runtime, RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE),
            groups: { readSnapshot: readGroup },
            readIdentity: () => ({ principalId: 'alice' }),
            nowEpochMs: () => nowEpochMs,
            batchWindowMs: 25
        });
        await hydrator.hydrateOpenConnections(new AbortController().signal);
        const assembled = assembleStateSnapshotMessages(
            native.sent.map(decodeSentALMessage),
            SCOPE,
            nowEpochMs
        );
        expect.soft(persisted).toMatchObject({
            state: 'removed',
            activeSessionIds: ['session-alice', 'session-bob'],
            nextHopsBySessionId: { 'session-alice': [], 'session-bob': [] }
        });
        expect.soft(assembled.map((message) => ({
            topicId: message.envelope.route.topicId,
            snapshot: JSON.parse(message.resource)
        }))).toEqual([{ topicId: 'overlay.topology', snapshot: persisted }]);
    });
    it('rejects group-revision coalescing metadata on RTT work', () => {
        const group = createGroupSnapshotWithCausalRevision(7, 6);
        const measurement = rtt('session-a', 'session-b', 1);
        const receiptId = toRtcRttMutationReceiptId(measurement);
        const entry = computeRtcTopologyOutboxInsert({
            ...topologyWorkBase(
                group,
                toRtcRttTopologyOutboxId(receiptId, group.group, `sha256:${'a'.repeat(64)}`)
            ),
            payloadKind: 'rtt-refresh',
            rtt: measurement,
            refinementObservationId: receiptId
        }).entry;
        const message = decodePersistedALMessage(entry.resource);
        const envelope = readJsonObject(message.payload.resource, 'RTC topology work envelope');
        const data = requireJsonObject(envelope.data, 'RTC topology work data');
        const resourceId = `${toScopedOverlayId(group.group)}:rtt-refresh`;
        const key = toAppQueueKey({
            topicId: message.route.topicId,
            resourceId,
            contextId: message.route.contextId
        });
        const incompatible: ALMessage = {
            ...message,
            id: { ...message.id, msgId: resourceId },
            route: key,
            payload: {
                ...message.payload,
                resource: JSON.stringify({
                    ...envelope,
                    resourceId,
                    data: {
                        ...data,
                        [COALESCED_APP_OUTBOX_WORK_FIELD]: {
                            generation: 1,
                            requestedAtEpochMs: 1_000,
                            windowOpenedAtEpochMs: 1_000,
                            dueAtEpochMs: 1_000,
                            reasons: ['rtt-refresh']
                        }
                    }
                })
            }
        };

        expect(() => readRtcTopologyWorkEnvelope(incompatible, AppOutboxType.RTC_TOPOLOGY_RECOMPUTE)).toThrow(/unexpected __rallarCoalescedWork/i);
    });

    it('rejects equal-causal queued RTT-refresh and finder authority with different content', async () => {
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        const queuedGroup = createGroupSnapshotWithCausalRevision(7, 6);
        const corruptFinderGroup: GroupSnapshot = {
            ...queuedGroup,
            group: {
                ...queuedGroup.group,
                displayName: 'equal tuple but different finder authority'
            }
        };
        await enqueueRttRefreshWork(outboxQueueReader, queuedGroup, rtt('session-a', 'session-b', 1));
        const [entry] = await entriesIn(queue);
        const runtimeRepository = new FakeRuntimeStateRepository();
        const topologyManagement = createGroupTopologyRuntimeOwners({
            findGroupSnapshotByRef: () => corruptFinderGroup,
            readCurrentGroupSnapshot: async () => corruptFinderGroup,
            readDeadLinkReports: async () => [],
            readRttMeasurements: () => [],
            topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 10 }),
            topologySnapshotRepository: new RtcTopologySnapshotRepository(runtimeRepository)
        });
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 10,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, {
                replace: async (entry) => entry
            }),
            topologyPlanning: topologyManagement.planning,
            executionRepository: new RtcTopologyExecutionRepository(runtimeRepository)
        });

        await expect(handler.onMessage(decodePersistedALMessage(entry!.resource), entry!)).rejects.toMatchObject({
            name: 'StateSnapshotRevisionConflictError'
        });
    });

    it('rejects incomparable queued RTT-refresh and finder authority after a lower-bound cache miss', async () => {
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        const queuedGroup = createGroupSnapshotWithCausalRevision(2, 1);
        const incomparableFinderGroup = createGroupSnapshotWithCausalRevision(1, 2);
        await enqueueRttRefreshWork(outboxQueueReader, queuedGroup, rtt('session-a', 'session-b', 1));
        const [entry] = await entriesIn(queue);
        const runtimeRepository = new FakeRuntimeStateRepository();
        const authoritySelections: Array<GroupStateCausalRevision | undefined> = [];
        const findGroupSnapshotByRef = (
            _groupRef: GroupRef,
            options?: Readonly<{
                minCausalRevision?: GroupStateCausalRevision;
            }>
        ) => {
            authoritySelections.push(options?.minCausalRevision);
            return options?.minCausalRevision ? undefined : incomparableFinderGroup;
        };
        const topologyManagement = createGroupTopologyRuntimeOwners({
            findGroupSnapshotByRef,
            readCurrentGroupSnapshot: async (ref, knownGroup) =>
                await findGroupSnapshotByRef(ref, {
                    minCausalRevision: knownGroup?.causalRevision
                }) ?? await findGroupSnapshotByRef(ref),
            readDeadLinkReports: async () => [],
            readRttMeasurements: () => [],
            topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 10 }),
            topologySnapshotRepository: new RtcTopologySnapshotRepository(runtimeRepository)
        });
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 10,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, {
                replace: async (entry) => entry
            }),
            topologyPlanning: topologyManagement.planning,
            executionRepository: new RtcTopologyExecutionRepository(runtimeRepository)
        });

        await expect(handler.onMessage(decodePersistedALMessage(entry!.resource), entry!)).rejects.toMatchObject({
            name: 'GroupStateSnapshotIncomparableError'
        });
        expect(authoritySelections).toEqual([queuedGroup.causalRevision, undefined]);
    });

    it('prefers durable group authority when cache state masks an incomparable RTT-refresh tuple', async () => {
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        const queuedGroup = createGroupSnapshotWithCausalRevision(2, 1);
        const durableGroup = createGroupSnapshotWithCausalRevision(1, 2);
        await enqueueRttRefreshWork(outboxQueueReader, queuedGroup, rtt('session-a', 'session-b', 1));
        const [entry] = await entriesIn(queue);
        const runtimeRepository = new FakeRuntimeStateRepository();
        const groupStateRepository = createTestGroupStateRepository(runtimeRepository);
        await groupStateRepository.putGroup(durableGroup.group);
        await Promise.all(durableGroup.members.map((member) => groupStateRepository.putMember(member)));
        const presenceSummary: GroupPresenceSummary = {
            applicationId: durableGroup.group.applicationId,
            workspaceId: durableGroup.group.workspaceId,
            groupId: durableGroup.group.groupId,
            causalRevision: durableGroup.causalRevision,
            activePrincipalIds: [],
            activeSessionIds: [],
            activeSessions: [],
            activePrincipalCount: 0,
            activeSessionCount: 0,
            computedAtEpochMs: 10
        };
        expect(await groupStateRepository.insertPresenceSummary(presenceSummary)).toMatchObject({
            status: 'applied'
        });
        const topologyManagement = createGroupTopologyRuntimeOwners({
            findGroupSnapshotByRef: () => {
                throw new Error('Durable authority must resolve before consulting process cache state');
            },
            readCurrentGroupSnapshot: async (ref) => await groupStateRepository.readSnapshot(ref),
            readDeadLinkReports: async () => [],
            readRttMeasurements: () => [],
            topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 10 }),
            topologySnapshotRepository: new RtcTopologySnapshotRepository(runtimeRepository)
        });
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 10,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, {
                replace: async (entry) => entry
            }),
            topologyPlanning: topologyManagement.planning,
            executionRepository: new RtcTopologyExecutionRepository(runtimeRepository)
        });

        await expect(handler.onMessage(decodePersistedALMessage(entry!.resource), entry!)).rejects.toMatchObject({
            name: 'GroupStateSnapshotIncomparableError'
        });
    });

    it.each(
        [
            'missing-causal-revision',
            'wrong-sender',
            'wrong-type',
            'invalid-forwarding',
            'invalid-qos-options',
            'invalid-diagnostics',
            'missing-target-workspace',
            'missing-room-broadcast-group-ref'
        ] as const
    )('rejects %s work before reading mutable authority', async (defect) => {
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        const group = createGroupSnapshot(4);
        await enqueueGroupRevisionWork(outboxQueueReader, group);
        const [entry] = await entriesIn(queue);
        const message = decodePersistedALMessage(entry.resource);
        let corruptMessage: ALMessage;
        if (defect === 'wrong-sender') {
            corruptMessage = {
                ...message,
                id: { ...message.id, senderId: 'wrong-server' }
            };
        }
        else if (defect === 'wrong-type') {
            corruptMessage = {
                ...message,
                payload: { ...message.payload, typeId: 'wrong-work-type' }
            };
        }
        else if (defect === 'invalid-forwarding') {
            corruptMessage = JSON.parse(
                JSON.stringify({
                    ...message,
                    forwarding: { fanoutLimit: 0 }
                })
            );
        }
        else if (defect === 'invalid-qos-options') {
            corruptMessage = JSON.parse(
                JSON.stringify({
                    ...message,
                    qos: {
                        retry: {
                            algo: 'exp-backoff',
                            opts: { maxAttempts: -1 }
                        }
                    }
                })
            );
        }
        else if (defect === 'invalid-diagnostics') {
            corruptMessage = JSON.parse(
                JSON.stringify({
                    ...message,
                    diagnostics: { visitedPeerIds: [''] }
                })
            );
        }
        else if (defect === 'missing-target-workspace') {
            corruptMessage = JSON.parse(
                JSON.stringify({
                    ...message,
                    targets: {
                        mode: 'multicast',
                        groupRef: {
                            applicationId: group.group.applicationId,
                            groupId: group.group.groupId
                        }
                    }
                })
            );
        }
        else if (defect === 'missing-room-broadcast-group-ref') {
            corruptMessage = JSON.parse(
                JSON.stringify({
                    ...message,
                    targets: {
                        mode: 'broadcast',
                        scope: 'room'
                    }
                })
            );
        }
        else {
            const envelope = readJsonObject(message.payload.resource, 'topology work envelope');
            const data = requireJsonObject(envelope.data, 'topology work data');
            const { sourceGroupStateCausalRevision: _sourceGroupStateCausalRevision, ...dataWithoutCausalRevision } = data;
            corruptMessage = {
                ...message,
                payload: {
                    ...message.payload,
                    resource: JSON.stringify({
                        ...envelope,
                        data: dataWithoutCausalRevision
                    })
                }
            };
        }
        const runtimeRepository = new FakeRuntimeStateRepository();
        const topologyManagement = createGroupTopologyRuntimeOwners({
            findGroupSnapshotByRef: () => {
                throw new Error('Malformed topology work must not read mutable authority');
            },
            readCurrentGroupSnapshot: async () => {
                throw new Error('Malformed topology work must not read mutable authority');
            },
            readDeadLinkReports: async () => [],
            readRttMeasurements: () => [],
            topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 10 }),
            topologySnapshotRepository: new RtcTopologySnapshotRepository(runtimeRepository)
        });
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 10,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, {
                replace: async (entry) => entry
            }),
            topologyPlanning: topologyManagement.planning,
            executionRepository: new RtcTopologyExecutionRepository(runtimeRepository)
        });

        await expect(handler.onMessage(corruptMessage, entry)).rejects.toBeInstanceOf(TypeError);
    });

    it('rejects retired RTT group-revision work before reading mutable authority', async () => {
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        const group = createGroupSnapshot(4);
        await enqueueGroupRevisionWork(outboxQueueReader, group);
        const [entry] = await entriesIn(queue);
        const message = decodePersistedALMessage(entry.resource);
        const envelope = readJsonObject(message.payload.resource, 'topology work envelope');
        const resourceId = toRtcRttTopologyOutboxId(
            toRtcRttMutationReceiptId(rtt('session-a', 'session-b', 1)),
            group.group,
            `sha256:${'a'.repeat(64)}`
        );
        const retiredRttMessage: ALMessage = {
            ...message,
            route: {
                ...message.route,
                resourceId: toAppQueueKey({ ...message.route, resourceId }).resourceId
            },
            payload: {
                ...message.payload,
                resource: JSON.stringify({ ...envelope, resourceId })
            }
        };
        const runtimeRepository = new FakeRuntimeStateRepository();
        const topologyManagement = createGroupTopologyRuntimeOwners({
            findGroupSnapshotByRef: () => {
                throw new Error('Malformed topology work must not read mutable authority');
            },
            readCurrentGroupSnapshot: async () => {
                throw new Error('Malformed topology work must not read mutable authority');
            },
            readDeadLinkReports: async () => [],
            readRttMeasurements: () => [],
            topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 10 }),
            topologySnapshotRepository: new RtcTopologySnapshotRepository(runtimeRepository)
        });
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 10,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, {
                replace: async (entry) => entry
            }),
            topologyPlanning: topologyManagement.planning,
            executionRepository: new RtcTopologyExecutionRepository(runtimeRepository)
        });

        expect(() =>
            readRtcTopologyWorkEnvelope(
                retiredRttMessage,
                AppOutboxType.RTC_TOPOLOGY_RECOMPUTE
            )
        ).toThrow(
            'RTC topology group-revision work cannot use an RTT durable identity'
        );
        await expect(handler.onMessage(retiredRttMessage, entry)).rejects.toBeInstanceOf(TypeError);
    });

    it('completes group-revision work for a removed group without planning or publishing', async () => {
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        const runtimeRepository = new FakeRuntimeStateRepository();
        const snapshots = new RtcTopologySnapshotRepository(runtimeRepository);
        const planning = createGroupTopologyRuntimeOwners({
            findGroupSnapshotByRef: () => undefined,
            readCurrentGroupSnapshot: async () => undefined,
            readDeadLinkReports: async () => [],
            readRttMeasurements: () => [],
            topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 10 }),
            topologySnapshotRepository: snapshots
        }).planning;
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 10,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, { replace: async (entry) => entry }),
            topologyPlanning: planning,
            executionRepository: new RtcTopologyExecutionRepository(runtimeRepository)
        });
        const group = createGroupSnapshot(4);
        await enqueueGroupRevisionWork(outboxQueueReader, group);
        const reserved = await queue.reserveEntries({
            typeIds: OutboxQueueReader.OUTBOX_DEQUEUE_TYPES,
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 1
        });
        const entry = [...reserved.values()][0]!;

        await expect(handler.onMessage(decodePersistedALMessage(entry.resource), entry)).resolves.toBeUndefined();

        expect((await queue.getItem(entry.key))?.status).toBe(EntityStatus.COMPLETED);
        expect(await snapshots.findSnapshot(group.group)).toBeUndefined();
    });

    it('skips sub-threshold RTT work before planning and reuses a qualifying retry decision', async () => {
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        let predictedDistanceMs = 0;
        const observedRttVersions: number[] = [];
        const observeRtt = (measurement: RttMeasurementInfo) => {
            observedRttVersions.push(measurement.version);
            predictedDistanceMs += 4;
            return true;
        };
        const refinement = new RtcRttRefinementService({
            gate: new RtcRttRefinementGate({
                minIntervalMs: 0,
                vivaldiDeltaThresholdMs: 10
            }),
            nowEpochMs: () => 1_000,
            observeRtt,
            readPredictedNodeData: () => predictedNodes(predictedDistanceMs)
        });
        const planned = new Error('planned');
        const readTopologyPlanningAuthority = async () => {
            throw planned;
        };
        const runtimeRepository = new FakeRuntimeStateRepository();
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 10,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, {
                replace: async (entry) => entry
            }),
            topologyPlanning: {
                readTopologyPlanningAuthority,
                readTopologyPlanningAuthorityIfPresent: readTopologyPlanningAuthority,
                readDurationNowMs: () => 0,
                observeCommittedTopology: vi.fn(),
                recordTopologyPlanningObservation: vi.fn(),
                recordTopologyPublication: vi.fn(),
                recordTopologyPlanFrozen: vi.fn(),
                recordTopologyRebuildSkippedFingerprint: vi.fn()
            },
            executionRepository: new RtcTopologyExecutionRepository(runtimeRepository),
            rttRefinementService: refinement
        });
        const group = createGroupSnapshot(3);

        for (const version of [1, 2]) {
            const entry = await enqueueAndReserveRtt({
                queue,
                outboxQueueReader,
                group,
                version
            });
            await expect(handler.onMessage(decodePersistedALMessage(entry.resource), entry)).resolves.toBeUndefined();
        }
        const qualifying = await enqueueAndReserveRtt({
            queue,
            outboxQueueReader,
            group,
            version: 3
        });
        await expect(handler.onMessage(decodePersistedALMessage(qualifying.resource), qualifying)).rejects.toBe(
            planned
        );
        await expect(handler.onMessage(decodePersistedALMessage(qualifying.resource), qualifying)).rejects.toBe(
            planned
        );
        expect(observedRttVersions).toEqual([1, 2, 3]);
    });

    // The refinement gate defers the replan, never the activation decision:
    // deferred RTT work for a connecting group still petitions the
    // criterion, so the measurement that crosses the threshold activates the
    // group instead of waiting for the deadline evaluation.
    it('petitions the criterion only after the deferred RTT reservation commits', async () => {
        const queue = new InMemoryQueueBox();
        let failCommit = true;
        const effects: string[] = [];
        const outboxQueueReader = new OutboxQueueReader(queue);
        const refinement = new RtcRttRefinementService({
            gate: new RtcRttRefinementGate({
                minIntervalMs: 0,
                vivaldiDeltaThresholdMs: Number.MAX_SAFE_INTEGER
            }),
            nowEpochMs: () => 1_000,
            observeRtt: () => true,
            readPredictedNodeData: () => predictedNodes(4)
        });
        const base = createGroupSnapshot(3);
        const group: GroupSnapshot = {
            ...base,
            group: {
                ...base.group,
                lifecycleState: 'connecting',
                establishmentStartedAtEpochMs: 500
            }
        };
        const planned = {
            sourceGroupStateCausalRevision: { groupRevision: 3, presenceRevision: 0 },
            state: 'active',
            overlayId: toScopedOverlayId(group.group),
            groupRef: group.group,
            name: 'room-1',
            topology: 'star',
            activeSessionIds: ['session-a', 'session-b'],
            nextHopsBySessionId: {
                'session-a': ['session-b'],
                'session-b': ['session-a']
            },
            degreeLimit: 5,
            version: 1,
            createdByClientId: 'owner',
            createdAtEpochMs: 1,
            updatedAtEpochMs: 1
        } as const;
        const runtimeRepository = new FakeRuntimeStateRepository();
        const snapshots = new RtcTopologySnapshotRepository(runtimeRepository);
        await expect(snapshots.commitSnapshot({ candidate: planned })).resolves.toMatchObject({
            status: 'accepted'
        });
        const planning = createGroupTopologyRuntimeOwners({
            findGroupSnapshotByRef: async () => group,
            readCurrentGroupSnapshot: async () => group,
            readDeadLinkReports: async () => [],
            readRttMeasurements: () => [rtt('session-a', 'session-b', 1)],
            topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => 1_000 }),
            topologySnapshotRepository: snapshots
        }).planning;
        const authority = await planning.readTopologyPlanningAuthority({
            groupRef: group.group,
            knownGroup: group
        });
        const submittedCommands: GroupSystemCommandSubmission[] = [];
        const reservationStatusesAtSubmission: Array<EntityStatus | undefined> = [];
        const submitCommand = async (submission: GroupSystemCommandSubmission) => {
            effects.push('criterion-submission');
            reservationStatusesAtSubmission.push((await entriesIn(queue))[0]?.status);
            submittedCommands.push(submission);
        };
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 1_000,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, {
                replace: async (entry) => entry
            }, {
                onStage: (stage) => {
                    effects.push(stage);
                    if (stage === 'transaction-commit-return' && failCommit) {
                        throw new Error('Injected commit failure');
                    }
                }
            }),
            topologyPlanning: {
                readTopologyPlanningAuthority: async () => authority,
                readTopologyPlanningAuthorityIfPresent: async () => authority,
                readDurationNowMs: () => 0,
                observeCommittedTopology: vi.fn(),
                recordTopologyPlanningObservation: vi.fn(),
                recordTopologyPublication: vi.fn(),
                recordTopologyPlanFrozen: vi.fn(),
                recordTopologyRebuildSkippedFingerprint: vi.fn()
            },
            executionRepository: new RtcTopologyExecutionRepository(runtimeRepository),
            rttRefinementService: refinement,
            formationCriterion: {
                deferred: {
                    minIntervalMs: 1_000,
                    nowEpochMs: () => 1_000,
                    schedule: () => {
                        throw new Error('Unexpected trailing criterion petition');
                    }
                },
                readLifecyclePolicy: async () => ({
                    status: 'present',
                    policy: {
                        ...createDefaultGroupLifecyclePolicy(),
                        activation: {
                            mode: 'threshold',
                            successRate: 1,
                            minimumViableRate: 0,
                            deadlineMs: 0,
                            maxFormationAttempts: 1,
                            strictConfirmation: false
                        }
                    }
                }),
                submitCommand
            }
        });

        const entry = await enqueueAndReserveRtt({
            queue,
            outboxQueueReader,
            group,
            version: 1
        });
        await expect(handler.onMessage(decodePersistedALMessage(entry.resource), entry)).rejects.toThrow(
            'Injected commit failure'
        );

        expect(submittedCommands).toEqual([]);
        expect((await queue.getItem(entry.key))?.status).toBe(EntityStatus.RESERVED);

        const redelivered = [...(await queue.reserveTimeoutEntries({
            typeIds: OutboxQueueReader.OUTBOX_DEQUEUE_TYPES,
            reservationInput: { maxToReserve: 1, maxAttempts: 2 },
            timeSinceStartTs: Temporal.Duration.from({ milliseconds: 0 })
        })).values()][0];
        if (!redelivered) {
            throw new Error('Expected the outer queue to redeliver RTC RTT work');
        }
        expect(redelivered.dequeueAudit.attempts).toBe(2);

        failCommit = false;
        effects.length = 0;
        await expect(
            handler.onMessage(decodePersistedALMessage(redelivered.resource), redelivered)
        ).resolves.toBeUndefined();

        expect(effects).toEqual([
            'reservation-finish',
            'transaction-commit-return',
            'criterion-submission'
        ]);
        expect(submittedCommands).toEqual([
            expect.objectContaining({ atEpochMs: 1_000, traceId: 'trace-rtc-topology-work-handler' })
        ]);
        expect(reservationStatusesAtSubmission).toEqual([EntityStatus.COMPLETED]);
    });

    it('claims zero-knob RTT work and reuses its canonical observation on retry', async () => {
        const queue = new InMemoryQueueBox();
        const outboxQueueReader = new OutboxQueueReader(queue);
        const observedRttVersions: number[] = [];
        const observeRtt = (measurement: RttMeasurementInfo) => {
            observedRttVersions.push(measurement.version);
            return true;
        };
        const refinement = new RtcRttRefinementService({
            gate: new RtcRttRefinementGate({ minIntervalMs: 0, vivaldiDeltaThresholdMs: 0 }),
            nowEpochMs: () => 1_000,
            observeRtt,
            readPredictedNodeData: () => predictedNodes(0)
        });
        const planned = new Error('planned');
        const readTopologyPlanningAuthority = async () => {
            throw planned;
        };
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 10,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader,
            database: createAppInboxTestDatabase(queue, {
                replace: async (entry) => entry
            }),
            topologyPlanning: {
                readTopologyPlanningAuthority,
                readTopologyPlanningAuthorityIfPresent: readTopologyPlanningAuthority,
                readDurationNowMs: () => 0,
                observeCommittedTopology: vi.fn(),
                recordTopologyPlanningObservation: vi.fn(),
                recordTopologyPublication: vi.fn(),
                recordTopologyPlanFrozen: vi.fn(),
                recordTopologyRebuildSkippedFingerprint: vi.fn()
            },
            executionRepository: new RtcTopologyExecutionRepository(new FakeRuntimeStateRepository()),
            rttRefinementService: refinement
        });
        const canonical = await enqueueAndReserveRtt({
            queue,
            outboxQueueReader,
            group: createGroupSnapshot(3),
            version: 1
        });
        await expect(handler.onMessage(decodePersistedALMessage(canonical.resource), canonical)).rejects.toBe(
            planned
        );
        await expect(handler.onMessage(decodePersistedALMessage(canonical.resource), canonical)).rejects.toBe(
            planned
        );
        expect(observedRttVersions).toEqual([1]);
    });
});

describe('RTC topology reshape-due work', () => {
    it('a reshape-due row whose gate is still closed at this server\'s clock is released for retry', async () => {
        const group = createGroupSnapshot(4);
        const runtime = new FakeRuntimeStateRepository();
        const heldGate = computeRtcTopologyReshapeGateWrite(group.group, {
            gate: { lastPassAtEpochMs: 100_000, consecutiveHeldPasses: 0, heldAtEpochMs: 103_000 },
            wantedReasons: ['kind-change']
        }, null);
        await runtime.upsert({
            namespace: RTC_TOPOLOGY_RESHAPE_GATES_NAMESPACE,
            key: heldGate.key,
            value: heldGate.value,
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
        const before = [...runtime.data];
        const queue = new InMemoryQueueBox();
        // The queue held the row until 115 000 by its own clock; this server's clock still reads 114 000.
        const readTopologyPlanningAuthority = async () => ({
            group,
            config: resolveGroupTopologyConfig({}),
            kindHysteresisWidths: { meshExitWidth: 4, treeExitWidth: 0 },
            rttReportingDegreeLimit: 5,
            rttMeasurements: [],
            deadLinkReports: [],
            deadLinkEndSessionIds: [],
            rttReplanMinimumLayoutAgeMs: 15_000,
            replanning: 'auto' as const,
            reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
            nowEpochMs: 114_000
        });
        const handler = createRtcTopologyWorkHandler({
            nowEpochMs: () => 114_000,
            finishedRetentionMs: 3_600_000,
            outboxQueueReader: new OutboxQueueReader(queue),
            database: createAppInboxTestDatabase(queue, { replace: async (entry) => entry }, { runtimeRepository: runtime }),
            executionRepository: new RtcTopologyExecutionRepository(runtime),
            topologyPlanning: {
                readTopologyPlanningAuthority,
                readTopologyPlanningAuthorityIfPresent: readTopologyPlanningAuthority,
                readDurationNowMs: () => 0,
                observeCommittedTopology: vi.fn(),
                recordTopologyPlanningObservation: vi.fn(),
                recordTopologyPublication: vi.fn(),
                recordTopologyPlanFrozen: vi.fn(),
                recordTopologyRebuildSkippedFingerprint: vi.fn()
            }
        });
        const queued = computeRtcTopologyReshapeDueEntry({
            groupRef: group.group,
            periodStartedAtEpochMs: 100_000,
            notBeforeEpochMs: 115_000,
            requestedAtEpochMs: 103_000,
            expireAtEpochMs: 4_102_444_800_000,
            senderId: 'server-1',
            traceId: 'trace-rtc-topology-work-handler'
        });
        const entry = { ...queued, status: EntityStatus.RESERVED, dequeueAudit: { attempts: 1 } };
        await queue.enqueueIfAbsent(entry);

        const released = handler.onMessage(decodePersistedALMessage(entry.resource), entry);

        await expect(released).rejects.toBeInstanceOf(NotReadyException);
        await expect(released).rejects.toMatchObject({ delayMs: 1_000 });
        expect([...runtime.data]).toEqual(before);
        expect((await queue.getItem(entry.key))?.status).toBe(EntityStatus.RESERVED);
    });
});

async function computeLatestPresenceTopologyWork({
    worker,
    repository,
    ref,
    nowEpochMs
}: ComputeLatestPresenceTopologyWorkInput): Promise<LatestPresenceTopologyWork> {
    const event = (await repository.listEvents(ref)).at(-1);
    if (!event) {
        throw new Error('Expected a group event for automatic presence-summary work');
    }
    const command: GroupPresenceSummaryWorkData = {
        effectKind: 'group-presence-summary',
        aggregateRef: ref,
        commandId: event.eventId,
        createdAtEpochMs: event.occurredAtEpochMs,
        expireAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
        acceptedCausalRevision: event.causalRevision,
        event
    };
    const read = await readSummaryWork(worker, command, nowEpochMs);
    const expansion = toSummaryExpansion(command, read);
    const computed = worker.compute(expansion);
    expect(worker.validate(expansion, computed)).toEqual([]);
    if (computed.topologyReplan.decision !== 'enqueue') {
        throw new Error('Expected automatic coalesced topology work');
    }
    const summary = computed.summary;
    if (summary.outcome === 'write') {
        const written = summary.operation === 'insert'
            ? await repository.insertPresenceSummary(summary.summary)
            : await repository.updatePresenceSummary(summary.summary, summary.expectedRevision);
        expect(written.status).toBe('applied');
    }
    return { work: computed.topologyReplan.work, summaryOutcome: summary.outcome };
}

async function reserveOnlyTopologyWork(queue: InMemoryQueueBox) {
    const reserved = await queue.reserveEntries({
        typeIds: OutboxQueueReader.OUTBOX_DEQUEUE_TYPES,
        statusIds: new Set([EntityStatus.NEW]),
        reservationInput: 1
    });
    const entry = [...reserved.values()][0];
    if (!entry) {
        throw new Error('Expected reserved automatic RTC topology work');
    }
    return entry;
}

async function entriesIn(queue: InMemoryQueueBox): Promise<ResourceEntry[]> {
    return await Promise.all((await queue.getAllKeys()).map((key) => queue.getItem(key))).then(
        (entries) => entries.filter((entry) => entry !== undefined)
    );
}

function readJsonObject(serialized: string, label: string): JsonWireObject {
    return requireJsonObject(
        decodeJsonWireText(serialized, label),
        label
    );
}

function requireJsonObject(value: JsonWireValue, label: string): JsonWireObject {
    if (!isJsonObject(value)) {
        throw new TypeError(`Expected ${label}`);
    }
    return value;
}

function isJsonObject(value: JsonWireValue): value is JsonWireObject {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rtt(sessionIdFrom: string, sessionIdTo: string, version: number): RttMeasurementInfo {
    return {
        sessionIdFrom,
        sessionIdTo,
        rttMs: version,
        createdAtEpochMs: version,
        version
    };
}

async function enqueueAndReserveRtt(input: EnqueueAndReserveRttInput): Promise<ResourceEntry> {
    const { queue, outboxQueueReader, group, version } = input;
    await enqueueRttRefreshWork(
        outboxQueueReader,
        group,
        rtt('session-a', 'session-b', version)
    );
    const reserved = await queue.reserveEntries({
        typeIds: OutboxQueueReader.OUTBOX_DEQUEUE_TYPES,
        statusIds: new Set([EntityStatus.NEW]),
        reservationInput: 1
    });
    const entry = [...reserved.values()][0];
    if (!entry) {
        throw new Error('Expected reserved RTC RTT work');
    }
    return entry;
}

async function enqueueGroupRevisionWork(
    outboxQueueReader: OutboxQueueReader,
    group: GroupSnapshot
): Promise<void> {
    await outboxQueueReader.outbox.enqueueIfAbsent(
        computeRtcTopologyOutboxInsert({
            ...topologyWorkBase(group, `group-revision-${group.causalRevision.groupRevision}`),
            payloadKind: 'group-revision',
            origin: 'automatic'
        }).entry
    );
}

async function enqueueRttRefreshWork(
    outboxQueueReader: OutboxQueueReader,
    group: GroupSnapshot,
    measurement: RttMeasurementInfo
): Promise<void> {
    const receiptId = toRtcRttMutationReceiptId(measurement);
    await outboxQueueReader.outbox.enqueueIfAbsent(
        computeRtcTopologyOutboxInsert({
            ...topologyWorkBase(
                group,
                toRtcRttTopologyOutboxId(receiptId, group.group, `sha256:${'a'.repeat(64)}`)
            ),
            payloadKind: 'rtt-refresh',
            rtt: measurement,
            refinementObservationId: receiptId
        }).entry
    );
}

interface TopologyWorkBase extends Omit<ComputedRtcTopologyOutbox, 'payloadKind'> {}

function topologyWorkBase(group: GroupSnapshot, resourceId: string): TopologyWorkBase {
    return {
        traceId: 'trace-rtc-topology-work-handler',
        commandId: resourceId,
        aggregateRef: group.group,
        acceptedCausalRevision: group.causalRevision,
        groupSnapshot: group,
        effectKind: 'rtc-topology-recompute' as const,
        createdAtEpochMs: 1_000,
        expireAtEpochMs: 4_102_444_800_000,
        senderId: 'server-1',
        resourceId,
        requestOptions: toCanonicalGroupTopologyConfigPatch({}),
        publish: true
    };
}

function predictedNodes(distanceMs: number): ReadonlyMap<string, VivaldiNodeData> {
    return new Map([
        ['session-a', { id: 'session-a', coords: [0], err: 0.1, rttMs: 0 }],
        ['session-b', { id: 'session-b', coords: [distanceMs], err: 0.1, rttMs: 0 }]
    ]);
}

function createGroupSnapshot(groupRevision: number): GroupSnapshot {
    const applicationId = 'app-1';
    const workspaceId = 'workspace-1';
    const groupId = 'room-1';
    return {
        causalRevision: {
            groupRevision,
            presenceRevision: 0
        },
        group: createTestGroup({
            applicationId,
            workspaceId,
            groupId,
            displayName: groupId,
            activeMemberCount: 1,
            ownerPrincipalId: 'owner',
            snapshotVersion: groupRevision,
            metadataVersion: 1,
            rosterVersion: 1,
            presenceVersion: 0,
            created: createAuditStamp(1),
            updated: createAuditStamp(groupRevision)
        }),
        members: [
            {
                applicationId,
                workspaceId,
                groupId,
                principalId: 'owner',
                role: 'owner',
                status: 'active',
                joined: createAuditStamp(1),
                updated: createAuditStamp(groupRevision),
                left: null,
                removed: null,
                banned: null,
                invitedByPrincipalId: null,
                invitationExpiresAtEpochMs: null
            }
        ],
        activeSessions: [],
        memberCount: 1,
        onlineMemberCount: 0,
        publicationGrants: []
    };
}

function createGroupSnapshotWithCausalRevision(
    groupRevision: number,
    presenceRevision: number
): GroupSnapshot {
    const snapshot = createGroupSnapshot(groupRevision);
    return {
        ...snapshot,
        causalRevision: { groupRevision, presenceRevision },
        group: {
            ...snapshot.group,
            snapshotVersion: groupRevision,
            presenceVersion: presenceRevision
        }
    };
}

function createAuditStamp(atEpochMs: number): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'service' as const, serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
}
