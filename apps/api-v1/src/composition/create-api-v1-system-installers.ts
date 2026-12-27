import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { RallarServerApplicationSystemInstallers } from '@shared-server/rallar-server/rallar-server-application.ts';
import {
    installRtcSignalingWsTopic,
    type RtcSignalingQueryTiming
} from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import { createCrdtWsMutationIngress } from '@shared-server/rallar-system/crdt/inbox/create-crdt-ws-mutation-ingress.ts';
import { installRallarCrdtWsTopics } from '@shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts';
import {
    computeActivationStatusClockEntry,
    type GroupActivationStatusClockWork
} from '@shared-server/rallar-system/group-state/activation-status-clock-outbox-entry.ts';
import { GroupConnectTriggerLatchRepository } from '@shared-server/rallar-system/group-state/persistence/group-connect-trigger-latch-repository.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { installRtcRttSystemTopic } from '@shared-server/rallar-system/rtc-rtt/topic/install-rtc-rtt-system-topic.ts';
import { installRtcDeadLinkReportTopic } from '@shared-server/rallar-system/topology/dead-link-report/install-rtc-dead-link-report-topic.ts';
import {
    installTopologyAppOutbox,
    type InstallTopologyAppOutboxOptions
} from '@shared-server/rallar-system/topology/runtime/install-topology-app-outbox.ts';
import type { RallarServerWsRouterOptions } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import type { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import {
    DEFAULT_STOPPED_SOCKET_CLOSE_DELAY_MS,
    initWsLifecycle,
    scheduleWsLifecycleRetry
} from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { RallarCrdtAdminReadRepository, RallarCrdtDocumentTypePolicy } from '@shared/crdt/mod.ts';
import type { EnqueueResourceEntryController } from '@shared/queuebox/queue-box-types.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';

import type {
    ApiV1GrantedWsTopicConfiguration,
    ApiV1RoomScopedWsTopicConfiguration
} from '../configuration/api-v1-configuration.ts';
import {
    createApiCrdtDocumentReadAuthorizer,
    createApiCrdtLiveReadAuthorizer
} from '../crdt/create-api-crdt-document-read-authorizer.ts';
import { toAuthorisedWsClientDisconnectInput, toGroupPresenceSessionCleanupInput } from '../routes/ws-routes.ts';
import {
    hasAuthorisedWsCloseFacts,
    releaseAuthorisedWsCloseFacts
} from '../runtime/rtc-topology/authorised-ws-connection-registry.ts';
import type { ApiV1Runtime } from './api-v1-runtime.ts';
import type { ApiV1TopologyServices } from './create-api-v1-topology-services.ts';
import { createApiV1WsConnectionHolderLeases } from './create-api-v1-ws-connection-holder-leases.ts';

export interface CreateApiV1SystemInstallersInput {
    readonly database: PSqlSql;
    readonly serviceId: string;
    readonly nowEpochMs: () => number;
    readonly finishedRetentionMs: number;
    readonly topology: ApiV1TopologyServices;
    readonly crdtLogRepository: RallarCrdtAdminReadRepository;
    readonly crdtPolicies: readonly RallarCrdtDocumentTypePolicy[];
    readonly grantedWsTopics: readonly ApiV1GrantedWsTopicConfiguration[];
    readonly roomScopedWsTopics: readonly ApiV1RoomScopedWsTopicConfiguration[];
    readonly livePublication: RallarServerWsRouterOptions['livePublication'];
    /** Relay and topology measurements are built only while timing is on. */
    readonly timing: RallarTimingSink | undefined;
    readonly rtcQueryTiming: RtcSignalingQueryTiming | undefined;
}

export interface ActivationStatusClockArmInput {
    readonly outbox: Pick<EnqueueResourceEntryController, 'enqueueIfAbsent'>;
    readonly serviceId: string;
    readonly nowEpochMs: () => number;
}

/** A clock outlives its due instant long enough to survive a slow queue, and no longer. */
const ACTIVATION_STATUS_CLOCK_EXPIRY_MS = 5 * 60_000;

export function createApiV1SystemInstallers(
    input: CreateApiV1SystemInstallersInput
): RallarServerApplicationSystemInstallers<ApiV1Runtime> {
    return {
        installSystemTopics: (runtime, ws) => installApiV1SystemTopics(input, runtime, ws),
        installWebSocketLifecycle: (runtime) => installApiV1WebSocketLifecycle(input, runtime)
    };
}

function installApiV1SystemTopics(
    input: CreateApiV1SystemInstallersInput,
    runtime: ApiV1Runtime,
    ws: RallarServerWsRouter
): void {
    installTopologyAppOutbox(createTopologyAppOutboxOptions(input, runtime));
    installRtcSignalingWsTopic({
        service: runtime.wsQBoxServerService,
        publication: input.livePublication,
        decideDelivery: runtime.sessionRoutes.decideDelivery,
        readRoom: (room) => runtime.groupStateService.readCurrentSnapshot(room),
        queryTiming: input.rtcQueryTiming,
        nowEpochMs: input.nowEpochMs,
        timers: createDefaultBackgroundTimers(),
        timing: input.timing
    });
    installRtcRttSystemTopic(runtime.wsQBoxServerService, {
        enqueueMutation: (enqueue) => runtime.rtcRttInboxService.enqueue(enqueue)
    });
    installRtcDeadLinkReportTopic(runtime.wsQBoxServerService, runtime.rtcDeadLinkReports);
    installApiV1CrdtTopics(input, runtime, ws);
    for (const topic of input.grantedWsTopics) {
        ws.defineTopic({ ...topic, scope: 'room', participation: 'granted' });
    }
    for (const topic of input.roomScopedWsTopics) {
        ws.defineTopic({ ...topic, scope: 'room', participation: 'members' });
    }
    ws.install();
}

function installApiV1CrdtTopics(
    input: CreateApiV1SystemInstallersInput,
    runtime: ApiV1Runtime,
    ws: RallarServerWsRouter
): void {
    const appCrdtInboxService = runtime.appCrdtInboxService;
    if (!appCrdtInboxService) {
        throw new Error('CRDT websocket topics require AppInbox mutation ingress');
    }

    installRallarCrdtWsTopics(ws, {
        logRepository: input.crdtLogRepository,
        mutationIngress: createCrdtWsMutationIngress(appCrdtInboxService),
        allowPrincipalDocuments: true,
        allowAppDocuments: true,
        policies: input.crdtPolicies,
        readSenderPrincipalId: async ({ sessionId }) =>
            (await runtime.authSessionRepository.findBySessionId(sessionId))?.clientId,
        authorizeDocument: createApiCrdtLiveReadAuthorizer({
            readSession: (sessionId) => runtime.authSessionRepository.findBySessionId(sessionId),
            authorizeRead: createApiCrdtDocumentReadAuthorizer({
                readGroupSnapshot: (ref) => runtime.groupsRepository.readSnapshot(ref),
                readClientSnapshot: (ref) => runtime.clientsRepository.readSnapshot(ref),
                nowEpochMs: input.nowEpochMs
            }),
            nowEpochMs: input.nowEpochMs
        })
    });
}

function createTopologyAppOutboxOptions(
    input: CreateApiV1SystemInstallersInput,
    runtime: ApiV1Runtime
): InstallTopologyAppOutboxOptions {
    const topology = input.topology;
    return {
        database: input.database,
        outboxQueueReader: runtime.outboxQueueReader,
        senderId: input.serviceId,
        wake: () => runtime.qboxEngine.wake(),
        wakeReplay: () => runtime.rtcTopologyReplay.wake('local-commit'),
        findGroupSnapshotByRef: (ref, cacheOptions) =>
            runtime.groupStateService.readSnapshotAtLeast(ref, cacheOptions ?? {}),
        executionRepository: runtime.rtcTopologyExecutionRepository,
        readPlannedTopologySnapshot: async (ref) => await topology.topologySnapshotRepository.findSnapshot(ref),
        topologyPlanning: topology.topologyPlanning,
        rttRefinementService: topology.rttRefinementService,
        topologyDelivery: runtime.rtcTopologyDelivery,
        nowEpochMs: topology.rtcTopologyOptions.now ?? Date.now,
        finishedRetentionMs: input.finishedRetentionMs,
        timing: input.timing,
        formationAutomation: {
            latches: new GroupConnectTriggerLatchRepository(new PSqlRuntimeStateRepository(input.database)),
            readGroup: async (ref) => await topology.groupStateRepository.findGroup(ref) ?? null,
            readPlanned: async (ref) => await topology.topologySnapshotRepository.findSnapshot(ref) ?? null,
            submitCommand: (submission) => runtime.groupStateInboxService.enqueueFormationAutomationCommand(submission),
            nowEpochMs: topology.rtcTopologyOptions.now ?? Date.now
        },
        formationCriterion: {
            deferred: {
                minIntervalMs: 1_000,
                nowEpochMs: input.nowEpochMs,
                schedule: (delayMs, callback) => {
                    setTimeout(() => {
                        void callback();
                    }, delayMs);
                }
            },
            readLifecyclePolicy: (ref) => topology.groupStateRepository.readLifecyclePolicy(ref),
            submitCommand: (submission) => runtime.groupStateInboxService.enqueueFormationCriterionCommand(submission)
        },
        activationStatus: {
            // Only topology work writes this derived status. No policy reads it (product decision 3).
            submitCommand: (submission) => runtime.groupStateInboxService.enqueueActivationStatusCommand(submission),
            readLifecyclePolicy: (ref) => topology.groupStateRepository.readLifecyclePolicy(ref),
            armStatusClock: createActivationStatusClockArm({
                outbox: runtime.outboxQueueReader.outbox,
                serviceId: input.serviceId,
                nowEpochMs: input.nowEpochMs
            })
        },
        topologyPublication: {
            readLifecyclePolicy: (ref) => topology.groupStateRepository.readLifecyclePolicy(ref),
            // Read the durable group row so the mint gate sees cross-server stage and identity writes (D289).
            findCurrentGroup: async (ref) => await topology.groupStateRepository.findGroup(ref) ?? null,
            submitCommand: (submission) => runtime.groupStateInboxService.enqueueTopologyPublicationCommand(submission)
        }
    };
}

/**
 * enqueueIfAbsent is the arm: the entry's key is the series and the band, so N nodes observing one dip write one row,
 * and a re-arm inside the dwell leaves the original due instant standing -- which is the dwell's meaning, continuous
 * time rather than a restart. The row carries the trace of the petition that armed it.
 */
export function createActivationStatusClockArm(
    input: ActivationStatusClockArmInput
): (work: GroupActivationStatusClockWork, traceId: string) => Promise<void> {
    return async (work, traceId) => {
        await input.outbox.enqueueIfAbsent(
            computeActivationStatusClockEntry({
                work,
                senderId: input.serviceId,
                createdAtEpochMs: input.nowEpochMs(),
                expireAtEpochMs: work.dueAtEpochMs + ACTIVATION_STATUS_CLOCK_EXPIRY_MS,
                traceId
            })
        );
    };
}

function installApiV1WebSocketLifecycle(
    input: CreateApiV1SystemInstallersInput,
    runtime: ApiV1Runtime
): void {
    const holderLeases = createApiV1WsConnectionHolderLeases(input.database);
    const ownHolderId = runtime.rtcTopologyDelivery.publisherStreamId;
    const lifecycle = initWsLifecycle(runtime.wsQBoxServerService, {
        now: input.nowEpochMs,
        enqueueClientSessionDisconnect: async (close) => {
            await runtime.appClientInboxService.enqueueAuthorisedWsClientDisconnect(
                toAuthorisedWsClientDisconnectInput(close),
                close.dueAtEpochMs
            );
        },
        enqueueGroupSessionCleanup: async (close) => {
            await runtime.groupStateInboxService.enqueueGroupSessionCleanup(
                toGroupPresenceSessionCleanupInput(close),
                close.dueAtEpochMs
            );
        },
        stoppedSocketCloseDelayMs: DEFAULT_STOPPED_SOCKET_CLOSE_DELAY_MS,
        hasCloseFacts: hasAuthorisedWsCloseFacts,
        releaseCloseFacts: releaseAuthorisedWsCloseFacts,
        readHoldsLease: async () => {
            const [ownLease] = await holderLeases.readHolderLeases([ownHolderId]);
            return ownLease?.state === 'live';
        },
        onFirstCloseDroppedWithoutLease: (close) =>
            console.warn(
                'WebSocket close dropped: this process no longer holds its connection lease, so a surviving process ' +
                    'closes its sockets; later drops are not logged. First session:',
                close.sessionId
            ),
        retry: {
            delaysMs: [
                ...DEFAULT_RESOURCE_INBOX_RETRY_POLICY.delaysAfterAttemptMs,
                DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxDelayMs
            ],
            schedule: scheduleWsLifecycleRetry
        }
    });
    runtime.backgroundTasks.register(() => lifecycle.stop());
}
