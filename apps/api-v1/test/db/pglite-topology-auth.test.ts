import { Temporal } from '@js-temporal/polyfill';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { configureSharedGraphRepositories } from '@shared-graph/repository/configure-shared-graph-repositories.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { decodeAppInboxEnqueue } from '@shared-server/rallar-system/app-inbox/app-inbox-command-decoding.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { createGroupStateService } from '@shared-server/rallar-system/group-state/group-state-service.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { RtcRttInboxService } from '@shared-server/rallar-system/rtc-rtt/inbox/rtc-rtt-inbox-service.ts';
import { RtcRttRepository } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository.ts';
import { installRtcRttSystemTopic } from '@shared-server/rallar-system/rtc-rtt/topic/install-rtc-rtt-system-topic.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { GroupTopologyConfigRepository } from '@shared-server/rallar-system/topology/config/persistence/group-topology-config-repository.ts';
import { decodeTopologyAppInboxAuthority } from '@shared-server/rallar-system/topology/inbox/topology-app-inbox-authority.ts';
import {
    decodeDurableTopologyAppInboxCommand,
    toTopologyAppInboxCommand
} from '@shared-server/rallar-system/topology/inbox/topology-app-inbox-command.ts';
import {
    type TopologyAppInboxCommand,
    type TopologyAppInboxRequestPayload
} from '@shared-server/rallar-system/topology/inbox/topology-app-inbox-contracts.ts';
import type { TopologyAppInboxResult } from '@shared-server/rallar-system/topology/inbox/topology-app-inbox-handler.ts';
import { TopologyInboxService } from '@shared-server/rallar-system/topology/inbox/topology-inbox-service.ts';
import { createGroupTopologyMutationOwners } from '@shared-server/rallar-system/topology/mutation/create-group-topology-mutation-owners.ts';
import { RtcTopologyOutboxWriter } from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-writer.ts';
import { createGroupTopologyRuntimeOwners } from '@shared-server/rallar-system/topology/runtime/create-group-topology-runtime-owners.ts';
import { RallarRtcTopologyService } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import {
    AppTopics,
    ConnectionContext,
    createDefaultWsQueueBoxServerService,
    InMemoryQueueBox,
    JsonWebSocketServer,
    newALEventRoute,
    newALUntargetedMessage
} from '@shared/mod.ts';
import { configureRttRepository } from '@shared/repository/rtt-repository.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { attachTestWebSocket } from '../../../../packages/tests/shared/websocket/attach-test-web-socket.ts';
import { createApiV1TestQueueResilience } from '../api-v1-test-queue-resilience.ts';
import {
    readPGliteDatabaseEpochMs,
    waitForPGliteQueueRow
} from './pglite-app-inbox-test-runtime.ts';
import { withPGliteSql } from './pglite-auth-test-harness.ts';
import { PGliteTestSocket } from './pglite-test-socket.ts';
import {
    requireTopologyMutationOwners,
    submitPGliteTopologyCommand,
    topologyGroupSnapshot,
    topologyGroupSnapshotWithSessions
} from './pglite-topology-test-runtime.ts';

const FUTURE_MS = Date.parse('9999-12-31T23:59:59.999Z');

interface NumericCountRow {
    readonly count: string | number;
}

interface ResourceInboxPayloadRow {
    readonly ri_resource: string;
}

interface AcceptedTopologyHttpCommand {
    readonly command: TopologyAppInboxCommand;
    readonly requestPayload: TopologyAppInboxRequestPayload;
    readonly divergentPayload: TopologyAppInboxRequestPayload;
    readonly result: TopologyAppInboxResult;
}

interface WrittenTopologyCommand {
    readonly command: TopologyAppInboxCommand;
    readonly result: Either<AppInboxFailure, TopologyAppInboxResult>;
}

test(
    'PGlite AppGroup reuses the first durable topology command and rejects divergent stable identity',
    async () => {
        await withPGliteSql(async (sql) => {
            const nowEpochMs = await readPGliteDatabaseEpochMs(sql);
            const runtime = new PSqlRuntimeStateRepository(sql);
            const resourceInbox = createPSqlResourceInboxRepository(sql, () => new Date(nowEpochMs));
            const resourceResults = new ResourceInboxResultsRepository(sql);
            const inboxReader = new InboxQueueReader(new PSqlQueueBox(resourceInbox, Temporal.Now.instant), {
                newLaneConcurrency: 1
            });
            const authSessions = new AuthSessionRepository(runtime);
            const authority: IssuedAuthSession = {
                clientId: 'owner',
                sessionId: 'owner-session',
                accessToken: 'owner-token',
                username: 'owner',
                issuedAtEpochMs: nowEpochMs - 1_000,
                expiresAtEpochMs: FUTURE_MS
            };
            await authSessions.putSession(authority);
            const groupRef = {
                applicationId: 'pglite-app-inbox-topology',
                workspaceId: 'replay',
                groupId: 'room'
            };
            const snapshot = topologyGroupSnapshot(groupRef);
            const groupRepository = new GroupStateRepository(runtime, new PSqlGroupStateEventRepository(runtime.sql));
            assert.equal((await groupRepository.insertGroup(snapshot.group)).status, 'applied');
            for (const member of snapshot.members) {
                await groupRepository.putMember(member);
            }
            const groupState = createGroupStateService({
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                readPlannedLayoutRow: () => Promise.resolve(null),
                readAcceptedLayoutRow: () => Promise.resolve(null),
                runtimeRepository: runtime,
                groupStateEventStore: new PSqlGroupStateEventRepository(sql),
                serviceId: 'pglite-app-inbox-topology',
                now: () => nowEpochMs
            });
            const topologyOutboxWriter = new RtcTopologyOutboxWriter({
                recordWrite: () => undefined
            });
            const topologyConfigRepository = new GroupTopologyConfigRepository(runtime);
            const topologyRuntimeOwners = createGroupTopologyRuntimeOwners({
                findGroupSnapshotByRef: (ref) => groupRepository.readSnapshot(ref),
                readCurrentGroupSnapshot: async (ref) => await groupRepository.readSnapshot(ref),
                readDeadLinkReports: async () => [],
                readRttMeasurements: () => [],
                configRepository: topologyConfigRepository,
                topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => nowEpochMs })
            });
            const topologyMutationOwners = createGroupTopologyMutationOwners({
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                groupStateRepository: groupRepository,
                configRepository: topologyConfigRepository,
                planning: topologyRuntimeOwners.planning,
                nowEpochMs: () => nowEpochMs,
                isPlatformAdmin: () => false,
                outboxWriter: topologyOutboxWriter
            });
            const appGroup = new TopologyInboxService(
                {
                    inboxQueueReader: inboxReader,
                    resourceInboxRepository: resourceInbox.entries,
                    resourceInboxResultsRepository: resourceResults,
                    database: sql,
                    groupStateService: groupState,
                    mutationOwners: requireTopologyMutationOwners(topologyMutationOwners)
                },
                {
                    finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                    serviceId: 'pglite-app-inbox-topology',
                    timing: undefined,
                    options: {
                        waitMaxElapsedMsecs: 5_000,
                        waitRetryIntervalMsecs: 1,
                        waitMaxRetryIntervalMsecs: 4,
                        waitJitterRatio: 0,
                        nowEpochMs: Date.now
                    }
                }
            );

            const rttGroup = topologyGroupSnapshotWithSessions({
                groupRef,
                ownerSessionId: authority.sessionId,
                peerSessionId: 'peer-session',
                nowEpochMs
            });
            const rtcRttInbox = new RtcRttInboxService(
                {
                    inboxQueueReader: inboxReader,
                    resourceInboxRepository: resourceInbox.entries,
                    resourceInboxResultsRepository: resourceResults,
                    database: sql,
                    groupStateService: groupState,
                    mutationDependencies: {
                        repository: new RtcRttRepository(runtime, { now: () => nowEpochMs }),
                        outboxWriter: topologyOutboxWriter,
                        readPolicyInputs: () =>
                            Promise.resolve({
                                candidateGroups: [rttGroup],
                                overlaySnapshotsByGroupKey: new Map(),
                                degreeLimit: 5
                            })
                    }
                },
                {
                    finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                    serviceId: 'pglite-app-inbox-topology',
                    options: { nowEpochMs: Date.now }
                }
            );

            const first = toTopologyAppInboxCommand({
                actor: { principalId: authority.clientId, sessionId: authority.sessionId },
                groupRef,
                requestId: 'stable-topology-request',
                capturedAtEpochMs: 1_000,
                payload: { operation: 'putConfig', config: { topologyKind: 'tree' } }
            });
            const firstPending = submitPGliteTopologyCommand(
                appGroup,
                authority,
                first
            );
            await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
            await inboxReader.dequeueInbox(
                InboxQueueReader.INBOX_DEQUEUE_TYPES,
                createApiV1TestQueueResilience()
            );
            const firstResult = await firstPending;
            assert.ok(firstResult.right);
            const acceptedHttpCommands: AcceptedTopologyHttpCommand[] = [{
                command: first,
                requestPayload: { operation: 'putConfig', config: { topologyKind: 'tree' } },
                divergentPayload: { operation: 'putConfig', config: { topologyKind: 'mesh' } },
                result: firstResult.right
            }];

            const replay = toTopologyAppInboxCommand({
                actor: first.actor,
                groupRef,
                requestId: first.requestId,
                capturedAtEpochMs: 9_000,
                payload: { operation: 'putConfig', config: { topologyKind: 'tree' } }
            });
            assert.equal(replay.commandHash, first.commandHash);
            const replayResult = await submitPGliteTopologyCommand(
                appGroup,
                authority,
                replay
            );
            assert.deepEqual(replayResult.right, firstResult.right);

            const [persisted] = await sql<ResourceInboxPayloadRow[]>`
      select ri_resource from resource_inbox
      where ri_type_id = 'APP_INBOX'
        and ri_resource_id = ${first.requestId}
    `;
            assert.ok(persisted);
            const message = decodePersistedALMessage(persisted.ri_resource);
            const envelope = decodeAppInboxEnqueue(JSON.parse(message.payload.resource));
            const command = decodeDurableTopologyAppInboxCommand(envelope.data);
            assert.equal(command.capturedAtEpochMs, 1_000);
            assert.equal(
                Number(
                    (await sql<NumericCountRow[]>`
        select count(*) as count from resource_inbox
        where ri_type_id = 'APP_INBOX'
          and ri_resource_id = ${first.requestId}
      `)[0]?.count
                ),
                1
            );

            for (
                const [requestId, payload, divergentPayload] of [
                    [
                        'stable-topology-override-put',
                        {
                            operation: 'putOverride',
                            config: { degreeLimit: 4 },
                            ttlMs: 60_000,
                            expiresAtEpochMs: null
                        },
                        {
                            operation: 'putOverride',
                            config: { degreeLimit: 5 },
                            ttlMs: 60_000,
                            expiresAtEpochMs: null
                        }
                    ],
                    [
                        'stable-topology-override-delete',
                        { operation: 'deleteOverride', target: 'override' },
                        {
                            operation: 'putOverride',
                            config: { degreeLimit: 3 },
                            ttlMs: 60_000,
                            expiresAtEpochMs: null
                        }
                    ],
                    [
                        'stable-topology-config-delete',
                        { operation: 'deleteConfig', target: 'config' },
                        { operation: 'putConfig', config: { topologyKind: 'mesh' } }
                    ],
                    [
                        'stable-topology-reconfigure',
                        { operation: 'reconfigureTopology', requestOptions: {}, publish: false },
                        { operation: 'reconfigureTopology', requestOptions: {}, publish: true }
                    ]
                ] as const
            ) {
                const command = toTopologyAppInboxCommand({
                    actor: first.actor,
                    groupRef,
                    requestId,
                    capturedAtEpochMs: nowEpochMs,
                    payload
                });
                const pending = submitPGliteTopologyCommand(appGroup, authority, command);
                await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
                await inboxReader.dequeueInbox(
                    InboxQueueReader.INBOX_DEQUEUE_TYPES,
                    createApiV1TestQueueResilience()
                );
                const result = await pending;
                assert.ok(result.right, `${payload.operation} did not complete`);
                acceptedHttpCommands.push({
                    command,
                    requestPayload: payload,
                    divergentPayload,
                    result: result.right
                });
            }

            const [outboxCountBeforeReplay] = await sql<NumericCountRow[]>`
      select count(*) as count from resource_inbox where ri_type_id = 'APP_OUTBOX'
    `;
            let freshProofRevision = 0;
            for (const accepted of acceptedHttpCommands) {
                freshProofRevision += 1;
                const freshAuthority: IssuedAuthSession = {
                    ...authority,
                    accessToken: `owner-replay-token-${freshProofRevision}`,
                    issuedAtEpochMs: authority.issuedAtEpochMs + freshProofRevision
                };
                await authSessions.putSession(freshAuthority);
                const replayAfterCurrentStateChanged = toTopologyAppInboxCommand({
                    actor: accepted.command.actor,
                    groupRef,
                    requestId: accepted.command.requestId,
                    capturedAtEpochMs: accepted.command.capturedAtEpochMs + 30_000,
                    payload: accepted.requestPayload
                });
                assert.equal(
                    replayAfterCurrentStateChanged.commandHash,
                    accepted.command.commandHash
                );
                const replayAfterChange = await submitPGliteTopologyCommand(
                    appGroup,
                    freshAuthority,
                    replayAfterCurrentStateChanged
                );
                assert.deepEqual(replayAfterChange.right, accepted.result);
                assert.equal(
                    Number(
                        (await sql<NumericCountRow[]>`
            select count(*) as count from resource_inbox
            where ri_type_id = 'APP_INBOX'
              and ri_resource_id = ${accepted.command.requestId}
          `)[0]?.count
                    ),
                    1
                );

                const divergent = toTopologyAppInboxCommand({
                    actor: accepted.command.actor,
                    groupRef,
                    requestId: accepted.command.requestId,
                    capturedAtEpochMs: accepted.command.capturedAtEpochMs + 60_000,
                    payload: accepted.divergentPayload
                });
                await assert.rejects(
                    () => submitPGliteTopologyCommand(appGroup, freshAuthority, divergent),
                    (error) =>
                        error instanceof Error &&
                        'code' in error && error.code === 'app-inbox-idempotency-conflict'
                );
            }
            assert.equal(freshProofRevision, 5);
            for (const accepted of acceptedHttpCommands) {
                const [durable] = await sql<ResourceInboxPayloadRow[]>`
        select ri_resource from resource_inbox
        where ri_type_id = 'APP_INBOX'
          and ri_resource_id = ${accepted.command.requestId}
      `;
                assert.ok(durable);
                const durableMessage = decodePersistedALMessage(durable.ri_resource);
                const durableEnvelope = decodeAppInboxEnqueue(JSON.parse(durableMessage.payload.resource));
                const durableAuthority = decodeTopologyAppInboxAuthority(durableEnvelope.authority);
                assert.equal(
                    durableAuthority.proof.principalId,
                    authority.clientId
                );
                assert.equal(
                    durableAuthority.proof.sessionId,
                    authority.sessionId
                );
                assert.equal(
                    durableAuthority.proof.sessionIssuedAtEpochMs,
                    authority.issuedAtEpochMs
                );
            }
            await authSessions.putSession(authority);
            assert.equal(
                Number(
                    (await sql<NumericCountRow[]>`
          select count(*) as count from resource_inbox where ri_type_id = 'APP_OUTBOX'
        `)[0]?.count
                ),
                Number(outboxCountBeforeReplay?.count)
            );

            const writeTopologyCommand = async (
                requestId: string,
                payload: TopologyAppInboxRequestPayload
            ): Promise<WrittenTopologyCommand> => {
                const command = toTopologyAppInboxCommand({
                    actor: first.actor,
                    groupRef,
                    requestId,
                    capturedAtEpochMs: nowEpochMs,
                    payload
                });
                const pending = submitPGliteTopologyCommand(appGroup, authority, command);
                await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
                await inboxReader.dequeueInbox(
                    InboxQueueReader.INBOX_DEQUEUE_TYPES,
                    createApiV1TestQueueResilience()
                );
                return { command, result: await pending };
            };
            assert.ok(
                (await writeTopologyCommand(
                    'topology-clear-durable-base',
                    { operation: 'putConfig', config: { degreeLimit: 4 } }
                )).result.right
            );
            assert.ok(
                (await writeTopologyCommand(
                    'topology-clear-override-base',
                    {
                        operation: 'putOverride',
                        config: { meshParamK: 3 },
                        ttlMs: 60_000,
                        expiresAtEpochMs: null
                    }
                )).result.right
            );
            const durableUpdateUnderOverride = await writeTopologyCommand(
                'topology-durable-under-full-override',
                { operation: 'putConfig', config: { degreeLimit: 3 } }
            );
            assert.ok(durableUpdateUnderOverride.result.right);
            const underOverride = await topologyRuntimeOwners.query.readConfig(groupRef);
            assert.equal(underOverride.durable?.config.degreeLimit, 3);
            assert.equal(underOverride.temporary?.config.degreeLimit, 4);
            assert.equal(underOverride.temporary?.expiresAtEpochMs, nowEpochMs + 60_000);
            assert.equal(underOverride.effective.degreeLimit, 4);

            const cleared = await writeTopologyCommand(
                'topology-clear-durable-field',
                { operation: 'putConfig', config: { degreeLimit: null } }
            );
            assert.ok(cleared.result.right);
            const afterClear = await topologyRuntimeOwners.query.readConfig(groupRef);
            assert.equal(afterClear.durable?.config.degreeLimit, 5);
            assert.equal(afterClear.effective.degreeLimit, 4);
            assert.equal(afterClear.effective.meshParamK, 3);

            assert.ok(
                (await writeTopologyCommand(
                    'topology-clear-override-field',
                    {
                        operation: 'putOverride',
                        config: { degreeLimit: null },
                        ttlMs: 60_000,
                        expiresAtEpochMs: null
                    }
                )).result.right
            );
            assert.equal((await topologyRuntimeOwners.query.readConfig(groupRef)).effective.degreeLimit, 5);

            assert.ok(
                (await writeTopologyCommand(
                    'topology-overwrite-after-clear',
                    { operation: 'putConfig', config: { degreeLimit: 7 } }
                )).result.right
            );
            const clearReplay = toTopologyAppInboxCommand({
                actor: first.actor,
                groupRef,
                requestId: cleared.command.requestId,
                capturedAtEpochMs: nowEpochMs + 90_000,
                payload: { operation: 'putConfig', config: { degreeLimit: null } }
            });
            assert.deepEqual(
                (await submitPGliteTopologyCommand(appGroup, authority, clearReplay)).right,
                cleared.result.right
            );
            assert.equal((await topologyRuntimeOwners.query.readConfig(groupRef)).durable?.config.degreeLimit, 7);
            const clearDivergent = toTopologyAppInboxCommand({
                actor: first.actor,
                groupRef,
                requestId: cleared.command.requestId,
                capturedAtEpochMs: nowEpochMs + 120_000,
                payload: { operation: 'putConfig', config: { degreeLimit: 5 } }
            });
            await assert.rejects(
                () => submitPGliteTopologyCommand(appGroup, authority, clearDivergent),
                (error) =>
                    error instanceof Error &&
                    'code' in error && error.code === 'app-inbox-idempotency-conflict'
            );

            configureRttRepository({ ttlMs: 60_000 });
            configureSharedGraphRepositories({
                graphs: { ttlMs: 60_000 },
                vivaldi: { ttlMs: 60_000 }
            });
            const wsServer = new JsonWebSocketServer();
            const wsSocket = new PGliteTestSocket();
            const wsConnection = new ConnectionContext({ id: authority.sessionId, socket: wsSocket });
            attachTestWebSocket(wsServer, wsConnection);
            const wsService = createDefaultWsQueueBoxServerService({
                inboundVolatileStores: undefined,
                outbox: new InMemoryQueueBox(new Map()),
                socket: wsServer,
                readAuthenticatedConnectionScope: (connection) =>
                    connection === wsConnection && wsServer.connections.get(connection.id) === connection
                        ? {
                            scope: { applicationId: groupRef.applicationId, workspaceId: groupRef.workspaceId },
                            expiresAtEpochMs: FUTURE_MS
                        }
                        : undefined,
                name: 'pglite-ws-ingress'
            });
            try {
                const wsIngressCapturedAt: number[] = [];
                const secondIngressCaptured = Promise.withResolvers<number>();
                installRtcRttSystemTopic(wsService, {
                    enqueueMutation: async (input) => {
                        wsIngressCapturedAt.push(input.capturedAtEpochMs);
                        if (wsIngressCapturedAt.length === 2) {
                            secondIngressCaptured.resolve(input.capturedAtEpochMs);
                        }
                        return await rtcRttInbox.enqueue(input);
                    }
                });
                const rtt = {
                    sessionIdFrom: authority.sessionId,
                    sessionIdTo: 'peer-session',
                    rttMs: 12,
                    createdAtEpochMs: nowEpochMs,
                    version: 1
                };
                const rttMessage = newALUntargetedMessage(
                    {
                        createdAtEpochMs: Date.now(),
                        senderId: authority.sessionId,
                        route: newALEventRoute(AppTopics.rtt, groupRef.groupId, 'pglite-rtt-replay'),
                        typeId: AppTopics.rtt,
                        resource: rtt,
                        options: { traceId: 'trace-pglite-rtt-ingress' }
                    }
                );
                const dispatchRtt = () =>
                    wsSocket.dispatchMessage(newALUntargetedMessage(
                        {
                            createdAtEpochMs: Date.now(),
                            senderId: authority.sessionId,
                            route: newALEventRoute(AppTopics.rtt, groupRef.groupId, 'pglite-rtt-replay-second'),
                            typeId: AppTopics.rtt,
                            resource: rtt
                        }
                    ));
                const rttAdmission = await wsService.acceptIncomingMessage(rttMessage, authority.sessionId);
                assert.deepEqual(rttAdmission.right, { kind: 'admitted' });
                await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
                await inboxReader.dequeueInbox(
                    InboxQueueReader.INBOX_DEQUEUE_TYPES,
                    createApiV1TestQueueResilience()
                );
                assert.equal(wsIngressCapturedAt.length, 1);
                assert.deepEqual(
                    await sql<{ traceId: string; }[]>`
                        select ri_resource::jsonb #>> '{id,traceId}' as "traceId" from resource_inbox
                        where ri_type_id = 'APP_INBOX'
                        and ri_resource::jsonb #>> '{payload,typeId}' = 'RTC_RTT_SUBMIT'
                    `,
                    [{ traceId: 'trace-pglite-rtt-ingress' }]
                );
                const secondIngressStartedAtEpochMs = Date.now();
                await dispatchRtt();
                const captureDeadline = setTimeout(
                    () => secondIngressCaptured.reject(new Error('Timed out waiting for the second RTT ingress')),
                    5_000
                );
                try {
                    const secondCapturedAtEpochMs = await secondIngressCaptured.promise;
                    assert.equal(wsIngressCapturedAt.length, 2);
                    assert.ok(secondCapturedAtEpochMs >= secondIngressStartedAtEpochMs);
                }
                finally {
                    clearTimeout(captureDeadline);
                }

                attachTestWebSocket(
                    wsServer,
                    new ConnectionContext({
                        id: authority.sessionId,
                        socket: new PGliteTestSocket()
                    })
                );
                await dispatchRtt();
                assert.equal(wsIngressCapturedAt.length, 2);
                const replacedAdmission = await wsService.acceptIncomingMessage(
                    newALUntargetedMessage(
                        {
                            createdAtEpochMs: Date.now(),
                            senderId: authority.sessionId,
                            route: newALEventRoute(AppTopics.rtt, groupRef.groupId, 'pglite-rtt-replaced'),
                            typeId: AppTopics.rtt,
                            resource: rtt
                        }
                    ),
                    authority.sessionId
                );
                assert.equal(replacedAdmission.left?.code, 'unauthorized');

                assert.equal(
                    Number(
                        (await sql<NumericCountRow[]>`
        select count(*) as count from resource_inbox
        where ri_type_id = 'APP_INBOX' and ri_status = 'COMPLETED'
      `)[0]?.count
                    ),
                    12
                );

                const otherPrincipal = {
                    ...authority,
                    clientId: 'other-principal',
                    sessionId: 'other-principal-session',
                    accessToken: 'other-principal-token'
                };
                await authSessions.putSession(otherPrincipal);
                const actorDivergent = toTopologyAppInboxCommand({
                    actor: {
                        principalId: otherPrincipal.clientId,
                        sessionId: otherPrincipal.sessionId
                    },
                    groupRef,
                    requestId: first.requestId,
                    capturedAtEpochMs: 15_000,
                    payload: { operation: 'putConfig', config: { topologyKind: 'tree' } }
                });
                await assert.rejects(
                    () => submitPGliteTopologyCommand(appGroup, otherPrincipal, actorDivergent),
                    (error) =>
                        error instanceof Error &&
                        'code' in error && error.code === 'app-inbox-idempotency-conflict'
                );

                const renewedAuthority = {
                    ...authority,
                    sessionId: 'owner-second-session',
                    accessToken: 'owner-second-token'
                };
                await authSessions.putSession(renewedAuthority);
                const renewedSessionReplay = toTopologyAppInboxCommand({
                    actor: {
                        principalId: renewedAuthority.clientId,
                        sessionId: renewedAuthority.sessionId
                    },
                    groupRef,
                    requestId: first.requestId,
                    capturedAtEpochMs: 15_000,
                    payload: { operation: 'putConfig', config: { topologyKind: 'tree' } }
                });
                assert.deepEqual(
                    (await submitPGliteTopologyCommand(
                        appGroup,
                        renewedAuthority,
                        renewedSessionReplay
                    )).right,
                    firstResult.right
                );

                const revokedCommand = toTopologyAppInboxCommand({
                    actor: first.actor,
                    groupRef,
                    requestId: 'revoked-before-topology-write',
                    capturedAtEpochMs: nowEpochMs,
                    payload: { operation: 'putConfig', config: { topologyKind: 'mesh' } }
                });
                const revokedPending = submitPGliteTopologyCommand(
                    appGroup,
                    authority,
                    revokedCommand
                );
                await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
                await authSessions.deleteSession(authority);
                await inboxReader.dequeueInbox(
                    InboxQueueReader.INBOX_DEQUEUE_TYPES,
                    createApiV1TestQueueResilience()
                );
                const revokedResult = await revokedPending;
                assert.match(revokedResult.left?.message ?? '', /revoked|authority|session/i);
                await assert.rejects(
                    () => submitPGliteTopologyCommand(appGroup, authority, first),
                    (error) =>
                        error instanceof Error &&
                        'code' in error && error.code === 'group-mutation-authority-denied'
                );
                assert.equal(
                    await new GroupTopologyConfigRepository(runtime).findMutationRecord(
                        groupRef,
                        revokedCommand.requestId
                    ),
                    undefined
                );
            }
            finally {
                wsService.dispose();
            }
        });
    }
);
