import { Temporal } from '@js-temporal/polyfill';
import { PSqlAppDataRepository } from '@shared-server/app-data/postgres/p-sql-app-data-repository.ts';
import { decodeRoomOwnedAppDataBindings, RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { installGroupMoveDeadline } from '@shared-server/rallar-system/group-state/move/group-move-inbox.ts';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import {
    createPSqlResourceInboxRepository,
    type PSqlResourceInboxRepository
} from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import {
    type AppInboxOptions
} from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';
import {
    createAppInboxRetryFinalizer,
    recordAppInboxRetryExhaustionTiming
} from '@shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts';
import { AppOutboxType } from '@shared-server/rallar-system/app-outbox/app-outbox-type.ts';
import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import {
    createHmacAuthCredentialIssuer
} from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { createClientStateService } from '@shared-server/rallar-system/client-state/client-state-service.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';
import {
    createCachedClientStateService
} from '@shared-server/rallar-system/client-state/snapshot/cached-client-state-service.ts';
import { ClientStateSnapshotReadThroughCache } from '@shared-server/rallar-system/client-state/snapshot/client-state-snapshot-read-through-cache.ts';
import { PSqlRoomDocumentRepository } from '@shared-server/rallar-system/crdt/persistence/psql-room-document-repository.ts';
import { createGroupStateService } from '@shared-server/rallar-system/group-state/group-state-service.ts';
import { GROUP_JOIN_PRECEDENCE } from '@shared-server/rallar-system/group-state/inbox/group-join-precedence.ts';
import { GroupStateInboxService } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-service.ts';
import { toGroupCommandExclusionKey } from '@shared-server/rallar-system/group-state/inbox/to-group-command-exclusion-key.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import type {
    GroupPolicyCapacityConfig
} from '@shared-server/rallar-system/group-state/policy/group-membership-admission-policy.ts';
import {
    GroupPresenceSummaryWork
} from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import {
    createCachedGroupStateService,
    type CachedGroupStateService
} from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import { GroupStateCurrentSnapshotCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import { GroupStateMembershipCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-membership-cache.ts';
import { GroupStateSnapshotReadThroughCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-snapshot-read-through-cache.ts';
import { createPrincipalGroupList } from '@shared-server/rallar-system/group-state/snapshot/principal-group-list.ts';
import type {
    CreateRallarMiddlewareOptions,
    RallarMiddlewareResilience
} from '@shared-server/rallar-system/middleware/rallar-middleware-construction.ts';
import type {
    RallarAdminInboxServiceFactory,
    RallarAuthInboxServiceFactory,
    RallarCrdtInboxServiceFactory
} from '@shared-server/rallar-system/middleware/rallar-middleware-inbox-service-factories.ts';
import {
    createGroupFormationMetricsRecorder,
    type RallarGroupFormationMetricsRecorder
} from '@shared-server/rallar-system/observability/formation-metrics.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import {
    createAppInboxCompletionRelay,
    type AppInboxCompletionNoticeChannel
} from '@shared-server/rallar-system/queue-pubsub/app-inbox-completion-notice.ts';
import { PSqlClientStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-client-state-event-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import {
    RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE,
    RtcTopologySnapshotRepository
} from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { RallarCrdtDocumentTypePolicy } from '@shared/crdt/mod.ts';
import { ResourceInboxCompletionNotifications } from '@shared/queuebox/resource-inbox/resource-inbox-completion-notifications.ts';
import type { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { GROUP_PRESENCE_SUMMARY_TOPIC } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import { createApiCrdtDocumentAuthorizer } from '../crdt/create-api-crdt-document-authorizer.ts';
import { createApiCrdtInboxFactory } from '../crdt/create-api-crdt-inbox-factory.ts';
import {
    createApiMutationInboxFactories,
    type ApiMutationInboxFactories
} from '../services/create-api-mutation-inbox-factories.ts';
import { createApiV1WsConnectionHolderLeases } from './create-api-v1-ws-connection-holder-leases.ts';

export interface ApiV1MutationRuntimeResilience {
    readonly inbox: ResourceInboxResilience;
    readonly outbox: ResourceInboxResilience;
    readonly appOutbox: ResourceInboxResilience;
}

export interface CreateApiV1MutationRuntimeInput {
    readonly roomOwnedAppDataBindings: readonly RoomOwnedAppData.Binding[];
    readonly database: PSqlSql;
    readonly serviceId: string;
    readonly wsOutboundAdmissionNamespace: string;
    readonly authCredentialSecret: string;
    readonly maxConcurrentPasswordDerivations: number;
    readonly nowEpochMs: () => number;
    readonly timing: RallarTimingSink;
    readonly outboxStageTiming?: RallarTimingSink;
    /** Present only while timing is on: one line per strict principal group list. */
    readonly principalGroupListTiming?: RallarTimingSink;
    readonly appInboxOptions: AppInboxOptions;
    readonly appInboxNewLaneConcurrency: number;
    readonly appInboxNewLaneHeldRows: number;
    /** How long a finished command's fact, result, derived outbox rows and idempotency record stay. */
    readonly appInboxFinishedRetentionMs: number;
    readonly disconnectedSessionRetentionMs: number;
    readonly groupCapacity: GroupPolicyCapacityConfig;
    /** The entries the group current-snapshot cache and the group membership cache each keep at most. */
    readonly groupCurrentSnapshotCacheMaxEntries: number;
    readonly groupFormationRecomputeDebounceMs: number;
    readonly groupFormationRecomputeMaxWaitMs: number;
    readonly adminClientIds: readonly string[];
    /** The clients whose stored sessions this server does not accept. */
    readonly refusedClientIds: readonly string[];
    readonly crdtPolicies: readonly RallarCrdtDocumentTypePolicy[];
    readonly resilience: ApiV1MutationRuntimeResilience;
    /** Relays a completion no local waiter observed to the other instances; undefined on a single instance. */
    readonly appInboxCompletionNotices: AppInboxCompletionNoticeChannel | undefined;
}

export interface ApiV1MutationRuntime {
    readonly database: PSqlSql;
    readonly serviceId: string;
    readonly appInboxOptions: AppInboxOptions;
    readonly appInboxFinishedRetentionMs: number;
    readonly queueBox: PSqlQueueBox;
    readonly resourceInboxRepository: PSqlResourceInboxRepository;
    readonly resourceInboxResultsRepository: ResourceInboxResultsRepository;
    readonly webSocketServer: JsonWebSocketServer;
    readonly runtimeStateRepository: PSqlRuntimeStateRepository;
    readonly authSessionRepository: AuthSessionRepository;
    readonly clientsRepository: ClientStateRepository;
    readonly groupsRepository: GroupStateRepository;
    readonly clientSnapshotCache: ClientStateSnapshotReadThroughCache;
    readonly groupSnapshotCache: GroupStateSnapshotReadThroughCache;
    readonly groupCurrentSnapshotCache: GroupStateCurrentSnapshotCache;
    readonly groupMembershipCache: GroupStateMembershipCache;
    readonly groupFormationMetrics: RallarGroupFormationMetricsRecorder;
    readonly groupStateService: CachedGroupStateService;
    readonly appInboxDequeueOptions: InboxQueueReader.Options;
    readonly createGroupStateInboxService: CreateRallarMiddlewareOptions['createGroupStateInboxService'];
    readonly createAppClientInboxService: CreateRallarMiddlewareOptions['createAppClientInboxService'];
    readonly createAppAuthInboxService: RallarAuthInboxServiceFactory;
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
    readonly createAppAdminInboxService: RallarAdminInboxServiceFactory;
    readonly createAppCrdtInboxService: RallarCrdtInboxServiceFactory;
    readonly resilience: RallarMiddlewareResilience;
}

interface ApiV1StateMutationDependencies {
    readonly database: PSqlSql;
    readonly serviceId: string;
    readonly nowEpochMs: () => number;
    readonly timing: RallarTimingSink;
    readonly outboxStageTiming?: RallarTimingSink;
    readonly appInboxOptions: AppInboxOptions;
    readonly appInboxFinishedRetentionMs: number;
    readonly resourceInboxRepository: PSqlResourceInboxRepository;
    readonly resourceInboxResultsRepository: ResourceInboxResultsRepository;
    readonly runtimeStateRepository: PSqlRuntimeStateRepository;
    readonly authSessionRepository: AuthSessionRepository;
    readonly clientStateEventStore: PSqlClientStateEventRepository;
    readonly clientSnapshotCache: ClientStateSnapshotReadThroughCache;
    readonly groupSnapshotCache: GroupStateSnapshotReadThroughCache;
    readonly groupFormationMetrics: RallarGroupFormationMetricsRecorder;
}

interface ApiV1MutationResources {
    readonly queueBox: PSqlQueueBox;
    readonly resourceInboxRepository: PSqlResourceInboxRepository;
    readonly resourceInboxResultsRepository: ResourceInboxResultsRepository;
    readonly runtimeStateRepository: PSqlRuntimeStateRepository;
    readonly authSessionRepository: AuthSessionRepository;
    readonly clientsRepository: ClientStateRepository;
    readonly groupsRepository: GroupStateRepository;
    readonly clientStateEventStore: PSqlClientStateEventRepository;
    readonly groupStateEventStore: PSqlGroupStateEventRepository;
    readonly clientSnapshotCache: ClientStateSnapshotReadThroughCache;
    readonly groupSnapshotCache: GroupStateSnapshotReadThroughCache;
    readonly groupCurrentSnapshotCache: GroupStateCurrentSnapshotCache;
    readonly groupMembershipCache: GroupStateMembershipCache;
    readonly groupFormationMetrics: RallarGroupFormationMetricsRecorder;
}

interface CreateGroupStateInboxServiceFactoryInput extends ApiV1StateMutationDependencies {
    readonly groupStateService: CachedGroupStateService;
    readonly resultReader: GroupStateRepository;
    readonly groupFormationRecomputeDebounceMs: number;
    readonly groupFormationRecomputeMaxWaitMs: number;
}

interface CreateAppClientInboxServiceFactoryInput extends ApiV1StateMutationDependencies {
    readonly groupMembershipCache: GroupStateMembershipCache;
    readonly disconnectedSessionRetentionMs: number;
    readonly wsOutboundAdmissionNamespace: string;
}

interface CreateAppAuthInboxServiceFactoryInput extends ApiV1StateMutationDependencies {
    readonly runtime: Pick<
        CreateApiV1MutationRuntimeInput,
        'authCredentialSecret' | 'refusedClientIds' | 'adminClientIds'
    >;
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
}

export function createApiV1MutationRuntime(
    input: CreateApiV1MutationRuntimeInput
): ApiV1MutationRuntime {
    decodeRoomOwnedAppDataBindings(input.roomOwnedAppDataBindings);
    const completionNotifications = ResourceInboxCompletionNotifications.createDefault(
        input.appInboxCompletionNotices === undefined
            ? undefined
            : createAppInboxCompletionRelay(input.appInboxCompletionNotices)
    );
    const appInboxDequeueOptions = createAppInboxDequeueOptions(input, completionNotifications);
    const resources = createApiV1MutationResources(input);
    const stateDependencies = createApiV1StateMutationDependencies(input, resources);
    const mutationFactories = createApiV1MutationInboxFactories(input, resources);
    const groupStateService = createMutationGroupStateService(input, resources);

    const passwordDerivationAdmission = new AuthPasswordDerivationAdmission({
        maxConcurrentDerivations: input.maxConcurrentPasswordDerivations
    });
    return {
        database: input.database,
        serviceId: input.serviceId,
        appInboxOptions: input.appInboxOptions,
        appInboxFinishedRetentionMs: input.appInboxFinishedRetentionMs,
        queueBox: resources.queueBox,
        resourceInboxRepository: resources.resourceInboxRepository,
        resourceInboxResultsRepository: resources.resourceInboxResultsRepository,
        webSocketServer: new JsonWebSocketServer().onWebsocketCallbacksDo('formation-metrics', {
            onFrameSent: resources.groupFormationMetrics.wsFrameSent
        }),
        runtimeStateRepository: resources.runtimeStateRepository,
        authSessionRepository: resources.authSessionRepository,
        clientsRepository: resources.clientsRepository,
        groupsRepository: resources.groupsRepository,
        clientSnapshotCache: resources.clientSnapshotCache,
        groupSnapshotCache: resources.groupSnapshotCache,
        groupCurrentSnapshotCache: resources.groupCurrentSnapshotCache,
        groupMembershipCache: resources.groupMembershipCache,
        groupFormationMetrics: resources.groupFormationMetrics,
        groupStateService,
        appInboxDequeueOptions,
        createGroupStateInboxService: createGroupStateInboxServiceFactory({
            ...stateDependencies,
            groupStateService,
            resultReader: resources.groupsRepository,
            groupFormationRecomputeDebounceMs: input.groupFormationRecomputeDebounceMs,
            groupFormationRecomputeMaxWaitMs: input.groupFormationRecomputeMaxWaitMs
        }),
        createAppClientInboxService: createAppClientInboxServiceFactory({
            ...stateDependencies,
            groupMembershipCache: resources.groupMembershipCache,
            disconnectedSessionRetentionMs: input.disconnectedSessionRetentionMs,
            wsOutboundAdmissionNamespace: input.wsOutboundAdmissionNamespace
        }),
        createAppAuthInboxService: createAppAuthInboxServiceFactory({
            ...stateDependencies,
            runtime: input,
            passwordDerivationAdmission
        }),
        passwordDerivationAdmission,
        ...mutationFactories,
        resilience: input.resilience
    };
}

function createMutationGroupStateService(
    input: CreateApiV1MutationRuntimeInput,
    resources: ApiV1MutationResources
): CachedGroupStateService {
    const plannedSnapshotRepository = new RtcTopologySnapshotRepository(
        resources.runtimeStateRepository
    );
    const acceptedSnapshotRepository = new RtcTopologySnapshotRepository(
        resources.runtimeStateRepository,
        RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE
    );
    return createCachedGroupStateService({
        durable: createGroupStateService({
            now: input.nowEpochMs,
            groupOwnedAppData: new RoomOwnedAppData(
                new PSqlAppDataRepository(input.database),
                input.roomOwnedAppDataBindings
            ),
            groupDocuments: new PSqlRoomDocumentRepository(input.database),
            runtimeRepository: resources.runtimeStateRepository,
            capacity: input.groupCapacity,
            groupStateEventStore: resources.groupStateEventStore,
            serviceId: input.serviceId,
            adminClientIds: input.adminClientIds,
            finishedRetentionMs: input.appInboxFinishedRetentionMs,
            timing: input.timing,
            readPlannedLayoutRow: async (ref) => {
                const planned = await plannedSnapshotRepository.findSnapshotEntry(ref);
                return planned
                    ? { snapshot: planned.value, revision: planned.entry.revision }
                    : null;
            },
            readAcceptedLayoutRow: async (ref) => {
                const accepted = await acceptedSnapshotRepository.findSnapshotEntry(ref);
                return accepted
                    ? { snapshot: accepted.value, revision: accepted.entry.revision }
                    : null;
            }
        }),
        cache: resources.groupSnapshotCache,
        current: resources.groupCurrentSnapshotCache,
        principalGroups: createPrincipalGroupList({
            repository: resources.groupsRepository,
            currentSnapshots: resources.groupCurrentSnapshotCache,
            timing: input.principalGroupListTiming,
            serviceId: input.serviceId
        })
    });
}

function createApiV1MutationResources(
    input: CreateApiV1MutationRuntimeInput
): ApiV1MutationResources {
    const { database, nowEpochMs } = input;
    const resourceInboxRepository = createPSqlResourceInboxRepository(database, () => new Date(nowEpochMs()));
    const resourceInboxResultsRepository = new ResourceInboxResultsRepository(database);
    const runtimeStateRepository = new PSqlRuntimeStateRepository(database);
    const authSessionRepository = new AuthSessionRepository(runtimeStateRepository, input.refusedClientIds);
    const clientStateEventStore = new PSqlClientStateEventRepository(database);
    const groupStateEventStore = new PSqlGroupStateEventRepository(database);
    const clientsRepository = new ClientStateRepository(runtimeStateRepository, clientStateEventStore);
    const groupsRepository = new GroupStateRepository(runtimeStateRepository, groupStateEventStore);
    return {
        queueBox: new PSqlQueueBox(resourceInboxRepository, Temporal.Now.instant),
        resourceInboxRepository,
        resourceInboxResultsRepository,
        runtimeStateRepository,
        authSessionRepository,
        clientsRepository,
        groupsRepository,
        clientStateEventStore,
        groupStateEventStore,
        clientSnapshotCache: new ClientStateSnapshotReadThroughCache({ clientsRepository }),
        groupSnapshotCache: new GroupStateSnapshotReadThroughCache({ groupsRepository }),
        groupCurrentSnapshotCache: new GroupStateCurrentSnapshotCache({
            repository: groupsRepository,
            versionReader: runtimeStateRepository,
            nowEpochMs,
            maxEntries: input.groupCurrentSnapshotCacheMaxEntries
        }),
        groupMembershipCache: new GroupStateMembershipCache({
            versionReader: runtimeStateRepository,
            nowEpochMs,
            maxEntries: input.groupCurrentSnapshotCacheMaxEntries
        }),
        groupFormationMetrics: createGroupFormationMetricsRecorder()
    };
}

function createApiV1StateMutationDependencies(
    input: CreateApiV1MutationRuntimeInput,
    resources: ApiV1MutationResources
): ApiV1StateMutationDependencies {
    return {
        database: input.database,
        serviceId: input.serviceId,
        nowEpochMs: input.nowEpochMs,
        timing: input.timing,
        outboxStageTiming: input.outboxStageTiming,
        appInboxOptions: input.appInboxOptions,
        appInboxFinishedRetentionMs: input.appInboxFinishedRetentionMs,
        resourceInboxRepository: resources.resourceInboxRepository,
        resourceInboxResultsRepository: resources.resourceInboxResultsRepository,
        runtimeStateRepository: resources.runtimeStateRepository,
        authSessionRepository: resources.authSessionRepository,
        clientStateEventStore: resources.clientStateEventStore,
        clientSnapshotCache: resources.clientSnapshotCache,
        groupSnapshotCache: resources.groupSnapshotCache,
        groupFormationMetrics: resources.groupFormationMetrics
    };
}

function createApiV1MutationInboxFactories(
    input: CreateApiV1MutationRuntimeInput,
    resources: ApiV1MutationResources
): ApiMutationInboxFactories {
    const currentAuthority = {
        readSession: (sessionId: string) => resources.authSessionRepository.findBySessionId(sessionId),
        authorizeDocument: createApiCrdtDocumentAuthorizer({
            readGroupSnapshot: (ref) => resources.groupsRepository.readSnapshot(ref),
            readClientSnapshot: (ref) => resources.clientsRepository.readSnapshot(ref),
            nowEpochMs: input.nowEpochMs
        }),
        adminClientIds: input.adminClientIds
    };
    const createAppCrdtInboxService = createApiCrdtInboxFactory({
        resourceInboxRepository: resources.resourceInboxRepository.entries,
        resourceInboxResultsRepository: resources.resourceInboxResultsRepository,
        database: input.database,
        serviceId: input.serviceId,
        timing: input.timing,
        options: input.appInboxOptions,
        finishedRetentionMs: input.appInboxFinishedRetentionMs,
        currentAuthority,
        policies: input.crdtPolicies
    });
    return createApiMutationInboxFactories({
        createAppCrdtInboxService,
        resourceInboxRepository: resources.resourceInboxRepository,
        resourceInboxResultsRepository: resources.resourceInboxResultsRepository,
        database: input.database,
        serviceId: input.serviceId,
        timing: input.timing,
        options: input.appInboxOptions,
        finishedRetentionMs: input.appInboxFinishedRetentionMs,
        currentAuthority
    });
}

function createGroupStateInboxServiceFactory(
    input: CreateGroupStateInboxServiceFactoryInput
): CreateRallarMiddlewareOptions['createGroupStateInboxService'] {
    return ({ inboxQueueReader, outboxQueueReader, wsQBoxServerService, wakeQueueEngine }) => {
        const presenceSummary = new GroupPresenceSummaryWork({
            runtimeRepository: input.runtimeStateRepository,
            outboxQueueReader,
            recomputeDebounceMs: input.groupFormationRecomputeDebounceMs,
            recomputeMaxWaitMs: input.groupFormationRecomputeMaxWaitMs,
            database: input.database,
            serviceId: input.serviceId,
            senderPeerId: wsQBoxServerService.name,
            wakeQueue: wakeQueueEngine,
            now: input.nowEpochMs,
            formationMetrics: input.groupFormationMetrics.presenceSummary,
            timing: input.outboxStageTiming
        });
        outboxQueueReader.onOutboxMessageDo(AppOutboxType.GROUP_PRESENCE_SUMMARY, {
            onMessage: async (message, entry) => await presenceSummary.writeReservedEntry(message, entry)
        }, [GROUP_PRESENCE_SUMMARY_TOPIC]);

        const service = new GroupStateInboxService(
            {
                inboxQueueReader: inboxQueueReader,
                resourceInboxRepository: input.resourceInboxRepository.entries,
                resourceInboxResultsRepository: input.resourceInboxResultsRepository,
                database: input.database,
                groupStateService: input.groupStateService,
                resultReader: input.resultReader
            },
            {
                serviceId: input.serviceId,
                finishedRetentionMs: input.appInboxFinishedRetentionMs,
                timing: input.timing,
                options: input.appInboxOptions,
                wakeOwningQueue: wakeQueueEngine,
                formationMetrics: input.groupFormationMetrics.groupMutation
            }
        );
        installGroupMoveDeadline({
            outboxQueueReader,
            enqueue: (command, traceId) => service.enqueueGroupMoveDeadline(command, traceId),
            now: input.nowEpochMs
        });
        return service;
    };
}

function createAppClientInboxServiceFactory(
    input: CreateAppClientInboxServiceFactoryInput
): CreateRallarMiddlewareOptions['createAppClientInboxService'] {
    return ({ inboxQueueReader, wakeQueueEngine }) => {
        const clientStateService = createCachedClientStateService({
            durable: createClientStateService({
                runtimeRepository: input.runtimeStateRepository,
                clientStateEventStore: input.clientStateEventStore,
                serviceId: input.serviceId,
                timing: input.timing,
                nowMs: input.nowEpochMs,
                groupMemberships: input.groupMembershipCache
            }),
            cache: input.clientSnapshotCache
        });

        return new AppClientInboxService(
            {
                inboxQueueReader: inboxQueueReader,
                resourceInboxRepository: input.resourceInboxRepository.entries,
                resourceInboxResultsRepository: input.resourceInboxResultsRepository,
                database: input.database,
                clientStateService: clientStateService,
                holderLeases: createApiV1WsConnectionHolderLeases(input.database)
            },
            {
                serviceId: input.serviceId,
                wsOutboundAdmissionNamespace: input.wsOutboundAdmissionNamespace,
                disconnectedSessionRetentionMs: input.disconnectedSessionRetentionMs,
                finishedRetentionMs: input.appInboxFinishedRetentionMs,
                timing: input.timing,
                options: input.appInboxOptions,
                wakeOwningQueue: wakeQueueEngine
            }
        );
    };
}

function createAppAuthInboxServiceFactory(
    input: CreateAppAuthInboxServiceFactoryInput
): RallarAuthInboxServiceFactory {
    const credentialIssuer = createHmacAuthCredentialIssuer(input.runtime.authCredentialSecret);
    const { passwordDerivationAdmission } = input;

    return ({ inboxQueueReader, wakeQueueEngine }) =>
        new AppAuthInboxService(
            {
                inboxQueueReader: inboxQueueReader,
                resourceInboxRepository: input.resourceInboxRepository.entries,
                resourceInboxResultsRepository: input.resourceInboxResultsRepository,
                database: input.database,
                authMutationService: createAuthMutationService({
                    runtimeRepository: input.runtimeStateRepository,
                    serviceId: input.serviceId,
                    refusedClientIds: input.runtime.refusedClientIds,
                    adminClientIds: input.runtime.adminClientIds
                }),
                credentialIssuer: credentialIssuer,
                passwordDerivationAdmission
            },
            {
                serviceId: input.serviceId,
                finishedRetentionMs: input.appInboxFinishedRetentionMs,
                timing: input.timing,
                options: input.appInboxOptions,
                wakeOwningQueue: wakeQueueEngine,
                authFactNowEpochMs: input.appInboxOptions.nowEpochMs
            }
        );
}

function createAppInboxDequeueOptions(
    input: CreateApiV1MutationRuntimeInput,
    completionNotifications: ResourceInboxCompletionNotifications
): InboxQueueReader.Options {
    const finalizeAppInboxRetry = createAppInboxRetryFinalizer({
        database: input.database,
        finishedRetentionMs: input.appInboxFinishedRetentionMs,
        timing: input.timing
    });
    return {
        newLaneConcurrency: input.appInboxNewLaneConcurrency,
        newLaneHeldRows: input.appInboxNewLaneHeldRows,
        toComputeExclusionKey: (_key, attempt) => toGroupCommandExclusionKey(attempt.entry),
        topicPrecedence: GROUP_JOIN_PRECEDENCE,
        completionNotifications,
        nowEpochMs: input.nowEpochMs,
        onRetryExhausted: finalizeAppInboxRetry,
        onRetryExhaustionRecovery: finalizeAppInboxRetry,
        onRetryExhaustionTelemetry: (exhaustion) => recordAppInboxRetryExhaustionTiming(input.timing, exhaustion)
    };
}
