import { Temporal } from '@js-temporal/polyfill';

import { decodeAppInboxEnqueue } from '@shared-server/rallar-system/app-inbox/app-inbox-command-decoding.ts';
import { AppInboxType, type AppInboxMessageContext } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { encodeAppInboxResult } from '@shared-server/rallar-system/app-inbox/app-inbox-registration-codecs.ts';
import { GROUP_STATE_APP_INBOX_TOPIC } from '@shared-server/rallar-system/app-inbox/app-inbox-topics.ts';
import { AppInboxTransactionWriter } from '@shared-server/rallar-system/app-inbox/handler/app-inbox-transaction-writer.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { GroupMutationIngress, GroupStateService } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { createGroupStateService } from '@shared-server/rallar-system/group-state/group-state-service.ts';
import { GroupStateInboxHandler } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-handler.ts';
import type { GroupStateInboxDurableResult } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import type { GroupFormationGroupMutationEvent } from '@shared-server/rallar-system/observability/formation-metrics.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { CreateGroupRequest, StateScope } from '@shared/api/state-types.ts';
import { Reservator } from '@shared/queuebox/dequeue/dequeue-controller.ts';
import { computeResourceInboxAttempt } from '@shared/queuebox/resource-inbox/resource-inbox-attempt-telemetry.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { ClaimableDeadlineClaim } from '@shared/resilience/timing/run-with-claimable-deadline.ts';

import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { TestResourceInbox, TestResourceInboxResults } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import {
    createAppInboxTestDatabase,
    type AppInboxTestDatabase,
    type AppInboxTestDatabaseStage
} from '../../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { authSession } from '../group-state-test-runtime.ts';

export const GROUP_STATE_TRANSACTION_BOUNDARY_TRACE_ID = 'trace-group-state-transaction-boundary';

const NOW_EPOCH_MS = Date.parse('2026-08-02T00:00:00.000Z');
const GROUP_ID = 'transaction-boundary-room';
const REQUEST_ID = 'create-transaction-boundary-room';
const SCOPE: StateScope = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };

const UNBOUNDED_TEST_DEADLINE: ClaimableDeadlineClaim = { tryClaim: () => true, isExpired: () => false };
export type GroupTransactionFailurePhase = 'domain-write' | AppInboxTestDatabaseStage;

export interface GroupStateTransactionBoundaryHarness {
    readonly context: AppInboxMessageContext<GroupStateInboxDurableResult>;
    readonly handler: GroupStateInboxHandler;
    readonly queue: TestResourceInbox;
    readonly results: TestResourceInboxResults;
    readonly repository: GroupStateRepository;
    readonly outboxEntries: ReadonlyMap<string, ResourceEntry>;
    readonly reachedStages: readonly string[];
    readonly observedSnapshots: readonly GroupSnapshot[];
    readonly formationMutationEvents: readonly GroupFormationGroupMutationEvent[];
    readonly transactionWriter: AppInboxTransactionWriter;
    readonly groupRef: GroupRef;
    readWakeCount(): number;
}

interface TransactionBoundaryStorage {
    readonly runtimeRepository: FakeRuntimeStateRepository;
    readonly queue: TestResourceInbox;
    readonly results: TestResourceInboxResults;
    readonly database: AppInboxTestDatabase;
    readonly reachedStages: string[];
    enableFailures(): void;
}

interface TransactionBoundaryGroupStateOwner {
    readonly service: GroupStateService;
    readonly observedSnapshots: GroupSnapshot[];
}

export async function createGroupStateTransactionBoundaryHarness(
    failurePhase?: GroupTransactionFailurePhase
): Promise<GroupStateTransactionBoundaryHarness> {
    const storage = createTransactionBoundaryStorage(failurePhase);
    const groupState = await createTransactionBoundaryGroupStateService(storage);
    const ingress = await groupState.service.captureMutationIngress(
        mutationDescriptor({ operation: 'createGroup', scope: SCOPE, groupId: GROUP_ID, request: createGroupRequest() }),
        createOwnerAuthority()
    );
    const context = await createReservedContext(storage.queue, ingress);
    const execution = createTransactionBoundaryExecution(storage, groupState);
    execution.transactionWriter.begin(context, UNBOUNDED_TEST_DEADLINE);
    return {
        context,
        ...execution,
        queue: storage.queue,
        results: storage.results,
        repository: createTestGroupStateRepository(
            storage.runtimeRepository,
            storage.database.groupEventStore
        ),
        outboxEntries: storage.database.outboxEntries,
        reachedStages: storage.reachedStages,
        observedSnapshots: groupState.observedSnapshots,
        groupRef: { ...SCOPE, groupId: GROUP_ID }
    };
}

export async function createReconfigureGroupStateTransactionBoundaryHarness(
    failurePhase: GroupTransactionFailurePhase
): Promise<GroupStateTransactionBoundaryHarness> {
    const storage = createTransactionBoundaryStorage(failurePhase, false);
    const groupState = await createTransactionBoundaryGroupStateService(storage);
    const execution = createTransactionBoundaryExecution(storage, groupState);
    const { handler, transactionWriter } = execution;
    const seedIngress = await groupState.service.captureMutationIngress(
        mutationDescriptor({
            operation: 'createGroup',
            scope: SCOPE,
            groupId: GROUP_ID,
            request: createHoldLandingGroupRequest()
        }),
        createOwnerAuthority()
    );
    const seedContext = await createReservedContext(storage.queue, seedIngress);
    transactionWriter.begin(seedContext, UNBOUNDED_TEST_DEADLINE);
    await handler.writeQueuedGroupStateMutation(seedContext);
    storage.reachedStages.length = 0;

    const ingress = await groupState.service.captureMutationIngress(
        mutationDescriptor({
            operation: 'reconfigureGroup',
            scope: SCOPE,
            groupId: GROUP_ID,
            request: reconfigureGroupRequest()
        }),
        createOwnerAuthority()
    );
    const context = await createReconfigureReservedContext(storage.queue, ingress);
    transactionWriter.begin(context, UNBOUNDED_TEST_DEADLINE);
    storage.enableFailures();
    return {
        context,
        ...execution,
        queue: storage.queue,
        results: storage.results,
        repository: createTestGroupStateRepository(storage.runtimeRepository, storage.database.groupEventStore),
        outboxEntries: storage.database.outboxEntries,
        reachedStages: storage.reachedStages,
        observedSnapshots: groupState.observedSnapshots,
        groupRef: { ...SCOPE, groupId: GROUP_ID }
    };
}

interface TransactionBoundaryExecution {
    readonly handler: GroupStateInboxHandler;
    readonly transactionWriter: AppInboxTransactionWriter;
    readonly formationMutationEvents: readonly GroupFormationGroupMutationEvent[];
    readWakeCount(): number;
}

function createTransactionBoundaryExecution(
    storage: TransactionBoundaryStorage,
    groupState: TransactionBoundaryGroupStateOwner
): TransactionBoundaryExecution {
    let wakeCount = 0;
    const transactionWriter = new AppInboxTransactionWriter(
        { database: storage.database, nowEpochMs: () => NOW_EPOCH_MS },
        { finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS, serviceId: 'server-12345678' }
    );
    const formationMutationEvents: GroupFormationGroupMutationEvent[] = [];
    const handler = new GroupStateInboxHandler({
        mutationService: groupState.service,
        sessionGenerationLifecycle: groupState.service.sessionGenerationLifecycle,
        resultReader: createTestGroupStateRepository(
            storage.runtimeRepository,
            storage.database.groupEventStore
        ),
        transactionWriter,
        getAttemptsWaitingBehind: () => [],
        observeSnapshot: async (snapshot) => snapshot,
        publicationTiming: undefined,
        nowEpochMs: () => NOW_EPOCH_MS,
        wakeQueue: () => {
            wakeCount += 1;
        },
        formationMetrics: (event) => {
            formationMutationEvents.push(event);
        }
    });
    return { handler, transactionWriter, formationMutationEvents, readWakeCount: () => wakeCount };
}

function createTransactionBoundaryStorage(
    failurePhase?: GroupTransactionFailurePhase,
    failuresEnabled = true
): TransactionBoundaryStorage {
    const runtimeRepository = new FakeRuntimeStateRepository();
    const queue = new TestResourceInbox();
    const results = new TestResourceInboxResults();
    const reachedStages: string[] = [];
    const database = createAppInboxTestDatabase(queue, results, {
        runtimeRepository,
        onStage: async (stage) => {
            reachedStages.push(stage);
            if (failuresEnabled && stage === failurePhase) {
                throw new Error(`controlled ${stage} failure`);
            }
        }
    });
    if (failurePhase === 'domain-write') {
        runtimeRepository.beforeConditionalWrite = () => {
            reachedStages.push('domain-write');
            if (failuresEnabled) {
                throw new Error('controlled domain-write failure');
            }
        };
    }
    return {
        runtimeRepository,
        queue,
        results,
        database,
        reachedStages,
        enableFailures: () => {
            failuresEnabled = true;
        }
    };
}

async function createTransactionBoundaryGroupStateService(
    storage: TransactionBoundaryStorage
): Promise<TransactionBoundaryGroupStateOwner> {
    const authSessions = new AuthSessionRepository(storage.runtimeRepository);
    const authority = createOwnerAuthority();
    await authSessions.putSession(authority);
    const groupStateService = createGroupStateService({
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        runtimeRepository: storage.runtimeRepository,
        groupStateEventStore: storage.database.groupEventStore,
        serviceId: 'server-12345678',
        readPlannedLayoutRow: async () => null,
        readAcceptedLayoutRow: async () => null,
        now: () => NOW_EPOCH_MS,
        randomId: () => 'fixed-random-id'
    });
    const observedSnapshots: GroupSnapshot[] = [];
    const service: GroupStateService = {
        ...groupStateService,
        observeSnapshot: (snapshot: GroupSnapshot) => {
            observedSnapshots.push(snapshot);
            return Promise.resolve(snapshot);
        }
    };
    return { service, observedSnapshots };
}

function createOwnerAuthority(): IssuedAuthSession {
    return {
        ...authSession({
            clientId: 'owner',
            sessionId: 'owner-session',
            accessToken: 'owner-token',
            nowEpochMs: NOW_EPOCH_MS
        }),
        expiresAtEpochMs: 253_402_300_799_999
    };
}

function createGroupRequest(): CreateGroupRequest {
    return {
        groupId: GROUP_ID,
        displayName: 'Transaction boundary room',
        kind: 'room',
        joinMode: 'open',
        createdByPrincipalId: 'owner',
        actorPrincipalId: 'owner',
        actorSessionId: 'owner-session',
        requestId: REQUEST_ID
    };
}

function createHoldLandingGroupRequest(): CreateGroupRequest {
    return {
        ...createGroupRequest(),
        lifecyclePolicy: { topology: { reconfigureLanding: 'hold' } }
    };
}

interface ReconfigureBoundaryRequest {
    readonly actorPrincipalId: string;
    readonly actorSessionId: string;
    readonly expectedFormationEpoch: number;
    readonly landing: null;
    readonly requestId: string;
}

function reconfigureGroupRequest(): ReconfigureBoundaryRequest {
    return {
        actorPrincipalId: 'owner',
        actorSessionId: 'owner-session',
        expectedFormationEpoch: 0,
        landing: null,
        requestId: 'reconfigure-transaction-boundary-room'
    };
}

async function createReservedContext(
    queue: TestResourceInbox,
    authority: GroupMutationIngress
): Promise<AppInboxMessageContext<GroupStateInboxDurableResult>> {
    const enqueue = decodeAppInboxEnqueue({
        type: AppInboxType.GROUP_CREATE,
        resourceId: REQUEST_ID,
        contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${GROUP_ID}`,
        authority,
        data: { scope: SCOPE, request: createGroupRequest() }
    });
    const createdAt = Temporal.Instant.fromEpochMilliseconds(NOW_EPOCH_MS);
    const entry: ResourceEntry = {
        key: {
            topicId: GROUP_STATE_APP_INBOX_TOPIC,
            resourceId: REQUEST_ID,
            contextId: requireContextId(enqueue.contextId)
        },
        resource: JSON.stringify(enqueue),
        typeId: AppInboxType.GROUP_CREATE,
        status: EntityStatus.RESERVED,
        audit: {
            date: createdAt.toZonedDateTimeISO('UTC').toPlainTime(),
            createdBy: 'owner',
            createdTs: createdAt.toZonedDateTimeISO('UTC').toPlainDateTime(),
            expiryTs: Temporal.Instant.from('9999-12-31T23:59:59.999Z')
        },
        dequeueAudit: { attempts: 1, startTs: createdAt }
    };
    await queue.enqueue(entry);
    return {
        enqueue,
        entry,
        message: newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'owner',
                route: newALRoute(entry.key.topicId, entry.key.contextId, entry.key.resourceId),
                typeId: enqueue.type,
                resource: enqueue,
                options: { traceId: GROUP_STATE_TRANSACTION_BOUNDARY_TRACE_ID }
            }
        ),
        attemptTelemetry: computeResourceInboxAttempt({
            entry: entry,
            selectedLane: Reservator.NEW,
            selectedAtEpochMs: Number(entry.audit.createdTs.toZonedDateTime('UTC').epochMilliseconds),
            selectedDueAtEpochMs: undefined,
            reservationLeaseMs: 60_000
        }).telemetry,
        encodeResult: (result) => encodeAppInboxResult(result, 'Group transaction test result')
    };
}

async function createReconfigureReservedContext(
    queue: TestResourceInbox,
    authority: GroupMutationIngress
): Promise<AppInboxMessageContext<GroupStateInboxDurableResult>> {
    const enqueue = decodeAppInboxEnqueue({
        type: AppInboxType.GROUP_RECONFIGURE,
        resourceId: 'reconfigure-transaction-boundary-room',
        contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${GROUP_ID}:reconfigure`,
        authority,
        data: { scope: SCOPE, groupId: GROUP_ID, request: reconfigureGroupRequest() }
    });
    const createdAt = Temporal.Instant.fromEpochMilliseconds(NOW_EPOCH_MS);
    const entry: ResourceEntry = {
        key: {
            topicId: GROUP_STATE_APP_INBOX_TOPIC,
            resourceId: 'reconfigure-transaction-boundary-room',
            contextId: requireContextId(enqueue.contextId)
        },
        resource: JSON.stringify(enqueue),
        typeId: AppInboxType.GROUP_RECONFIGURE,
        status: EntityStatus.RESERVED,
        audit: {
            date: createdAt.toZonedDateTimeISO('UTC').toPlainTime(),
            createdBy: 'owner',
            createdTs: createdAt.toZonedDateTimeISO('UTC').toPlainDateTime(),
            expiryTs: Temporal.Instant.from('9999-12-31T23:59:59.999Z')
        },
        dequeueAudit: { attempts: 1, startTs: createdAt }
    };
    await queue.enqueue(entry);
    return {
        enqueue,
        entry,
        message: newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'owner',
                route: newALRoute(entry.key.topicId, entry.key.contextId, entry.key.resourceId),
                typeId: enqueue.type,
                resource: enqueue,
                options: { traceId: GROUP_STATE_TRANSACTION_BOUNDARY_TRACE_ID }
            }
        ),
        attemptTelemetry: computeResourceInboxAttempt({
            entry: entry,
            selectedLane: Reservator.NEW,
            selectedAtEpochMs: Number(entry.audit.createdTs.toZonedDateTime('UTC').epochMilliseconds),
            selectedDueAtEpochMs: undefined,
            reservationLeaseMs: 60_000
        }).telemetry,
        encodeResult: (result) => encodeAppInboxResult(result, 'Group transaction test result')
    };
}

function requireContextId(value: string | undefined): string {
    if (value === undefined || value.length === 0) {
        throw new TypeError('Group transaction contextId is required');
    }
    return value;
}
