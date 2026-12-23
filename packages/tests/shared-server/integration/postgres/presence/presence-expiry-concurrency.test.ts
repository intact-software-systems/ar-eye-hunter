import {
    mkdtemp,
    rm,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { ClientMutationComputed } from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { clientStateSessionStorageKey } from '@shared-server/rallar-system/client-state/persistence/client-state-session-storage-key.ts';
import { encodeClientStateStorageKeyPart } from '@shared-server/rallar-system/client-state/persistence/client-state-storage-key-codec.ts';
import { requireGroupMutationReceipt } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result-codec.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { PSqlClientStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-client-state-event-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { RuntimeStateOptimisticTransactionalRepositoryLike } from '@shared-server/runtime-state/runtime-state-repository.ts';
import type { ClientSessionRef } from '@shared/api/client-types.ts';
import type {
    AuditStamp,
    Group,
    GroupEvent,
    GroupRef
} from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { createTestGroup } from '../../../../create-test-group.ts';
import { readDirectResourceOutboxEntries } from '../../../rallar-system/app-outbox/direct-resource-outbox-lifecycle.ts';
import { assertMembershipWorkerOutbox, assertWorkerOutboxLifecycle } from '../../../rallar-system/app-outbox/postgres/worker-outbox-lifecycle-assertions.ts';
import { createTestGroupStateRuntime } from '../../../rallar-system/group-state/group-state-test-runtime.ts';
import { createRuntimeStatePostgresSql } from '../../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { createPostgresTestRequestIdFactory } from '../test-support/create-postgres-test-request-id-factory.ts';
import { createPostgresAppInboxWorkerRuntime, createPostgresAppInboxWorkerTrace } from '../test-support/postgres-app-inbox-worker-runtime.ts';
import {
    createPostgresAppInboxTestAuthority,
    groupAppInboxStart,
    runGroupAppInbox,
    toAuthenticatedGroupAppInboxEnqueue,
    toGroupAppInboxStorageCommandId,
    unwrapAppInboxResult
} from '../test-support/postgres-group-app-inbox-mutation.ts';
import { waitForPostgresAppInboxWorkerParticipants } from '../test-support/postgres-worker-barrier.ts';
import {
    assertIndependentBarrierWorkers,
    assertOneWorkerRebased,
    expectCompactWorkerOutput,
    expectPendingWorkerOutboxes,
    readTrace,
    requireArrayEntry,
    runBarrierWorkerPair,
    spawnWorker,
    workerBarrier,
    type WorkerHandle,
    type WorkerInput
} from './presence-concurrency-worker-test-runtime.ts';
import {
    BarrierPSqlRuntimeStateRepository,
    cleanupPostgresPresenceClients,
    cleanupRuntimeState,
    createPostgresClientService,
    createPostgresGroupRuntime,
    GroupPresenceReadBarrier,
    PrincipalReadBarrier,
    seedConnectedClientSession,
    seedExpiredClientSession,
    seedExpiredGroupPresenceSession
} from './presence-expiry-concurrency-test-runtime.ts';

const POSTGRES_INTEGRATION_ENABLED = process.env.RALLAR_POSTGRES_INTEGRATION === '1';
const postgresIt = POSTGRES_INTEGRATION_ENABLED ? it : it.skip;
const requestIdFor = createPostgresTestRequestIdFactory();

describe('Postgres presence expiry concurrency', () => {
    postgresIt(
        'rejects client and group worker inputs without request ids before mutation',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const scope = uniqueScope('worker-request-id');
            const groupRef: GroupRef = { ...scope, groupId: 'room-1' };
            const atEpochMs = Date.now();
            const sessionRef: ClientSessionRef = {
                ...scope,
                principalId: 'alice',
                clientInstanceId: 'browser-1',
                sessionId: 'session-1'
            };
            const tmpDirPath = await mkdtemp(path.join(tmpdir(), 'rallar-worker-request-id-'));
            const inputs: readonly WorkerInput[] = [
                {
                    command: 'client-heartbeat',
                    scope,
                    atEpochMs: atEpochMs + 1_000,
                    traceFilePath: path.join(tmpDirPath, 'client-trace.json'),
                    barrier: {
                        readyDirectoryPath: path.join(tmpDirPath, 'client-ready'),
                        releaseFilePath: path.join(tmpDirPath, 'client-release')
                    },
                    principalId: sessionRef.principalId,
                    clientInstanceId: sessionRef.clientInstanceId,
                    sessionId: sessionRef.sessionId,
                    request: {
                        generationId: 'generation-1',
                        lastHeartbeatAtEpochMs: atEpochMs + 1_000,
                        expiresAtEpochMs: atEpochMs + 61_000,
                        actorPrincipalId: sessionRef.principalId
                    }
                },
                {
                    command: 'group-join',
                    scope,
                    groupId: groupRef.groupId,
                    atEpochMs: atEpochMs + 1_000,
                    traceFilePath: path.join(tmpDirPath, 'group-trace.json'),
                    barrier: {
                        readyDirectoryPath: path.join(tmpDirPath, 'group-ready'),
                        releaseFilePath: path.join(tmpDirPath, 'group-release')
                    },
                    request: {
                        actorPrincipalId: 'bob',
                        actorSessionId: 'bob-session'
                    }
                }
            ];
            const handles: WorkerHandle[] = [];

            try {
                await seedConnectedClientSession({ sql: setupSql, scope, sessionRef, atEpochMs });
                const setup = createTestGroupStateRuntime({
                    runtimeRepository: new PSqlRuntimeStateRepository(setupSql),
                    groupStateEventStoreFor: createGroupStateEventRepository,
                    now: () => atEpochMs,
                    serviceId: 'postgres-worker-request-id-setup'
                }).service;
                await setup.createGroup(scope, {
                    groupId: groupRef.groupId,
                    displayName: 'Worker request id',
                    kind: 'room',
                    joinMode: 'open',
                    maxMembers: 4,
                    createdByPrincipalId: 'alice',
                    actorPrincipalId: 'alice',
                    actorSessionId: 'alice-session',
                    requestId: requestIdFor('worker-request-id-create')
                });
                await Promise.all(
                    inputs.map((input) => writeFile(input.barrier.releaseFilePath, 'release', 'utf8'))
                );
                handles.push(...inputs.map((input) => spawnWorker(databaseUrl, input)));

                await Promise.all(
                    handles.map((handle) => expect(handle.done).rejects.toThrow('requestId is required'))
                );
                const clientSession = await createClientStateRepository(setupSql).findSession(sessionRef);
                expect(clientSession).toMatchObject({
                    generationId: 'generation-1',
                    lastHeartbeatAtEpochMs: atEpochMs,
                    expiresAtEpochMs: atEpochMs + 60_000
                });
                const group = await createGroupStateRepository(setupSql).readSnapshot(groupRef);
                expect(group?.members.some((member) => member.principalId === 'bob')).toBe(false);
                const traces = await Promise.all(inputs.map((input) => readTrace(input.traceFilePath)));
                expect(traces.map((trace) => trace.barrierWaitCount)).toEqual([0, 0]);
            }
            finally {
                await Promise.allSettled(handles.map((handle) => handle.done));
                await cleanupRuntimeState(setupSql, scope.applicationId);
                await setupSql.end();
                await rm(tmpDirPath, { recursive: true, force: true });
            }
        },
        60_000
    );

    postgresIt(
        'rebases independent client heartbeat workers with compact durable receipts',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const scope = uniqueScope('client-worker-heartbeat');
            const atEpochMs = Date.now();
            const sessionRef: ClientSessionRef = {
                ...scope,
                principalId: 'alice',
                clientInstanceId: 'browser-1',
                sessionId: 'session-1'
            };
            const tmpDirPath = await mkdtemp(path.join(tmpdir(), 'rallar-client-heartbeat-'));
            const inputs: readonly WorkerInput[] = [0, 1].map((index) => ({
                command: 'client-heartbeat',
                scope,
                atEpochMs: atEpochMs + 1_000 + index,
                traceFilePath: path.join(tmpDirPath, `heartbeat-${index}-trace.json`),
                barrier: {
                    readyDirectoryPath: path.join(tmpDirPath, 'heartbeat-ready'),
                    releaseFilePath: path.join(tmpDirPath, 'heartbeat-release')
                },
                principalId: sessionRef.principalId,
                clientInstanceId: sessionRef.clientInstanceId,
                sessionId: sessionRef.sessionId,
                request: {
                    generationId: 'generation-1',
                    lastHeartbeatAtEpochMs: atEpochMs + 1_000 + index,
                    expiresAtEpochMs: atEpochMs + 61_000 + index,
                    actorPrincipalId: sessionRef.principalId,
                    actorSessionId: sessionRef.sessionId,
                    requestId: requestIdFor(`worker-client-heartbeat-${index}`)
                }
            }));
            const handles: WorkerHandle[] = [];

            try {
                await seedConnectedClientSession({ sql: setupSql, scope, sessionRef, atEpochMs });
                handles.push(...inputs.map((input) => spawnWorker(databaseUrl, input)));
                await waitForPostgresAppInboxWorkerParticipants(
                    inputs[0]!.barrier.readyDirectoryPath,
                    handles.length,
                    handles.map((handle) => handle.done)
                );
                await writeFile(inputs[0]!.barrier.releaseFilePath, 'release', 'utf8');
                const outputs = await Promise.all(handles.map((handle) => handle.done));

                outputs.forEach(expectCompactWorkerOutput);
                expect(
                    outputs.find((output) => output.requestId === requestIdFor('worker-client-heartbeat-1'))
                ).toMatchObject({ domainStatus: 'applied' });
                expect(
                    outputs.find((output) => output.requestId === requestIdFor('worker-client-heartbeat-0'))
                        ?.domainStatus
                ).toMatch(/^(applied|no-op)$/u);
                expect(outputs.map((output) => output.attemptCount).sort()).toEqual([1, 2]);
                const traces = await Promise.all(inputs.map((input) => readTrace(input.traceFilePath)));
                await assertOneWorkerRebased({ sql: setupSql, scope, outputs, traces });
                expect(await createClientStateRepository(setupSql).findSession(sessionRef)).toMatchObject({
                    generationId: 'generation-1',
                    lastHeartbeatAtEpochMs: atEpochMs + 1_001,
                    expiresAtEpochMs: atEpochMs + 61_001
                });
                await expectPendingWorkerOutboxes({
                    sql: setupSql,
                    outputs: outputs.filter((output) => output.domainStatus === 'applied'),
                    kind: 'client',
                    effects: ['principal-state:event']
                });
            }
            finally {
                await Promise.allSettled(handles.map((handle) => handle.done));
                await cleanupRuntimeState(setupSql, scope.applicationId);
                await setupSql.end();
                await rm(tmpDirPath, { recursive: true, force: true });
            }
        },
        60_000
    );

    postgresIt(
        'rebases independent client disconnect and reconnect workers without stale generation loss',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const scope = uniqueScope('client-worker-reconnect');
            const atEpochMs = Date.now();
            const sessionRef: ClientSessionRef = {
                ...scope,
                principalId: 'alice',
                clientInstanceId: 'browser-1',
                sessionId: 'reused-session'
            };
            const tmpDirPath = await mkdtemp(path.join(tmpdir(), 'rallar-client-worker-race-'));
            const releaseFilePath = path.join(tmpDirPath, 'client-race-release');
            const inputs: readonly WorkerInput[] = [
                {
                    command: 'client-disconnect',
                    scope,
                    atEpochMs: atEpochMs + 1_000,
                    traceFilePath: path.join(tmpDirPath, 'disconnect-trace.json'),
                    barrier: {
                        readyDirectoryPath: path.join(tmpDirPath, 'client-race-ready'),
                        releaseFilePath
                    },
                    principalId: sessionRef.principalId,
                    clientInstanceId: sessionRef.clientInstanceId,
                    sessionId: sessionRef.sessionId,
                    request: {
                        generationId: 'generation-1',
                        disconnectedAtEpochMs: atEpochMs + 1_000,
                        actorPrincipalId: sessionRef.principalId,
                        actorSessionId: sessionRef.sessionId,
                        requestId: requestIdFor('worker-client-disconnect')
                    }
                },
                {
                    command: 'client-reconnect',
                    scope,
                    atEpochMs: atEpochMs + 1_001,
                    traceFilePath: path.join(tmpDirPath, 'reconnect-trace.json'),
                    barrier: {
                        readyDirectoryPath: path.join(tmpDirPath, 'client-race-ready'),
                        releaseFilePath
                    },
                    principalId: sessionRef.principalId,
                    clientInstanceId: sessionRef.clientInstanceId,
                    sessionId: sessionRef.sessionId,
                    request: {
                        generationId: 'generation-2',
                        connectionId: 'connection-2',
                        connectedAtEpochMs: atEpochMs + 1_001,
                        lastHeartbeatAtEpochMs: atEpochMs + 1_001,
                        expiresAtEpochMs: atEpochMs + 61_001,
                        actorPrincipalId: sessionRef.principalId,
                        actorSessionId: sessionRef.sessionId,
                        requestId: requestIdFor('worker-client-reconnect')
                    }
                }
            ];
            const handles: WorkerHandle[] = [];

            try {
                await seedConnectedClientSession({ sql: setupSql, scope, sessionRef, atEpochMs });
                const repository = createClientStateRepository(setupSql);
                const replaced = await repository.findSession(sessionRef);
                handles.push(...inputs.map((input) => spawnWorker(databaseUrl, input)));
                await waitForPostgresAppInboxWorkerParticipants(
                    inputs[0]!.barrier.readyDirectoryPath,
                    handles.length,
                    handles.map((handle) => handle.done)
                );
                await writeFile(releaseFilePath, 'release', 'utf8');

                const outputs = await Promise.all(handles.map((handle) => handle.done));
                outputs.forEach(expectCompactWorkerOutput);
                expect(outputs.find((output) => output.operation === 'client-reconnect')).toMatchObject({
                    domainStatus: 'applied'
                });
                expect(
                    outputs.find((output) => output.operation === 'client-disconnect')?.domainStatus
                ).toMatch(/^(applied|no-op)$/u);
                expect(outputs.map((output) => output.attemptCount).sort()).toEqual([1, 2]);
                const traces = await Promise.all(inputs.map((input) => readTrace(input.traceFilePath)));
                await assertOneWorkerRebased({ sql: setupSql, scope, outputs, traces });

                const reconnected = await repository.findSession(sessionRef);
                expect(reconnected).toMatchObject({
                    status: 'active',
                    generationId: 'generation-2',
                    connectionId: 'connection-2'
                });
                expect(reconnected!.generationVersion).toBeGreaterThan(replaced!.generationVersion);
                await expectPendingWorkerOutboxes({
                    sql: setupSql,
                    outputs: outputs.filter((output) => output.domainStatus === 'applied'),
                    kind: 'client',
                    effects: ['principal-state:event']
                });
                expect(JSON.stringify(outputs)).not.toMatch(/DATABASE_URL|accessToken|commandMac|app:app/u);
            }
            finally {
                await Promise.allSettled(handles.map((handle) => handle.done));
                await cleanupRuntimeState(setupSql, scope.applicationId);
                await setupSql.end();
                await rm(tmpDirPath, { recursive: true, force: true });
            }
        },
        60_000
    );

    postgresIt(
        'rebases independent group join and ban workers and retains both accepted mutations',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const scope = uniqueScope('group-worker-membership');
            const groupRef: GroupRef = { ...scope, groupId: 'room-1' };
            const atEpochMs = Date.now();
            const tmpDirPath = await mkdtemp(path.join(tmpdir(), 'rallar-group-worker-race-'));
            const releaseFilePath = path.join(tmpDirPath, 'release');
            const inputs: readonly WorkerInput[] = [
                {
                    command: 'group-join',
                    scope,
                    groupId: groupRef.groupId,
                    atEpochMs: atEpochMs + 1_000,
                    traceFilePath: path.join(tmpDirPath, 'join-trace.json'),
                    barrier: {
                        readyDirectoryPath: path.join(tmpDirPath, 'membership-ready'),
                        releaseFilePath
                    },
                    request: {
                        actorPrincipalId: 'bob',
                        actorSessionId: 'bob-session',
                        requestId: requestIdFor('worker-group-join-bob')
                    }
                },
                {
                    command: 'group-ban',
                    scope,
                    groupId: groupRef.groupId,
                    targetPrincipalId: 'carol',
                    atEpochMs: atEpochMs + 1_001,
                    traceFilePath: path.join(tmpDirPath, 'ban-trace.json'),
                    barrier: {
                        readyDirectoryPath: path.join(tmpDirPath, 'membership-ready'),
                        releaseFilePath
                    },
                    request: {
                        actorPrincipalId: 'alice',
                        actorSessionId: 'alice-session',
                        requestId: requestIdFor('worker-group-ban-carol')
                    }
                }
            ];
            const handles: WorkerHandle[] = [];

            try {
                const setup = createTestGroupStateRuntime({
                    runtimeRepository: new PSqlRuntimeStateRepository(setupSql),
                    groupStateEventStoreFor: createGroupStateEventRepository,
                    now: () => atEpochMs,
                    serviceId: 'postgres-worker-group-setup'
                }).service;
                await setup.createGroup(scope, {
                    groupId: groupRef.groupId,
                    displayName: 'Worker membership race',
                    kind: 'room',
                    joinMode: 'open',
                    maxMembers: 4,
                    createdByPrincipalId: 'alice',
                    actorPrincipalId: 'alice',
                    actorSessionId: 'alice-session',
                    requestId: requestIdFor('worker-group-create')
                });
                await setup.upsertMember(scope, groupRef.groupId, 'carol', {
                    status: 'active',
                    actorPrincipalId: 'carol',
                    actorSessionId: 'carol-session',
                    requestId: requestIdFor('worker-group-add-carol')
                });
                handles.push(...inputs.map((input) => spawnWorker(databaseUrl, input)));
                await waitForPostgresAppInboxWorkerParticipants(
                    inputs[0]!.barrier.readyDirectoryPath,
                    handles.length,
                    handles.map((handle) => handle.done)
                );
                await writeFile(releaseFilePath, 'release', 'utf8');

                const outputs = await Promise.all(handles.map((handle) => handle.done));
                outputs.forEach(expectCompactWorkerOutput);
                expect(outputs.every((output) => output.domainStatus === 'applied')).toBe(true);
                expect(outputs.map((output) => output.attemptCount).sort()).toEqual([1, 2]);
                expect(outputs.map((output) => output.domainStatus)).toEqual(['applied', 'applied']);
                const traces = await Promise.all(inputs.map((input) => readTrace(input.traceFilePath)));
                await assertOneWorkerRebased({ sql: setupSql, scope, outputs, traces });
                const repository = createGroupStateRepository(setupSql);
                const snapshot = await repository.readSnapshot(groupRef);
                expect(snapshot?.members.find((member) => member.principalId === 'bob')).toMatchObject({
                    status: 'active'
                });
                expect(snapshot?.members.find((member) => member.principalId === 'carol')).toMatchObject({
                    status: 'banned'
                });
                const ids = outputs.flatMap((output) => output.outboxIds);
                expect(new Set(ids).size).toBe(ids.length);
                await assertMembershipWorkerOutbox(setupSql, groupRef, 'bob', outputs[0]!);
                await assertMembershipWorkerOutbox(setupSql, groupRef, 'carol', outputs[1]!);
            }
            finally {
                await Promise.allSettled(handles.map((handle) => handle.done));
                await cleanupRuntimeState(setupSql, scope.applicationId);
                await setupSql.end();
                await rm(tmpDirPath, { recursive: true, force: true });
            }
        },
        60_000
    );

    postgresIt(
        'runs group presence connect heartbeat and disconnect through independent barrier workers',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const scope = uniqueScope('group-worker-presence-lifecycle');
            const groupRef: GroupRef = { ...scope, groupId: 'room-1' };
            const atEpochMs = Date.now();
            const tmpDirPath = await mkdtemp(path.join(tmpdir(), 'rallar-group-presence-worker-'));
            const principals = ['bob', 'carol'] as const;
            const sessions = ['bob-session', 'carol-session'] as const;

            try {
                const setup = createTestGroupStateRuntime({
                    runtimeRepository: new PSqlRuntimeStateRepository(setupSql),
                    groupStateEventStoreFor: createGroupStateEventRepository,
                    now: () => atEpochMs,
                    serviceId: 'postgres-worker-presence-setup'
                }).service;
                await setup.createGroup(scope, {
                    groupId: groupRef.groupId,
                    displayName: 'Worker presence lifecycle',
                    kind: 'room',
                    joinMode: 'open',
                    maxMembers: 4,
                    createdByPrincipalId: 'alice',
                    actorPrincipalId: 'alice',
                    actorSessionId: 'alice-session',
                    requestId: requestIdFor('worker-presence-create')
                });
                for (const principalId of principals) {
                    await setup.upsertMember(scope, groupRef.groupId, principalId, {
                        status: 'active',
                        actorPrincipalId: principalId,
                        actorSessionId: `${principalId}-session`,
                        requestId: requestIdFor(`worker-presence-member-${principalId}`)
                    });
                }

                const connectInputs: readonly WorkerInput[] = principals.map((principalId, index) => ({
                    command: 'group-presence-connect',
                    scope,
                    groupId: groupRef.groupId,
                    sessionId: sessions[index],
                    atEpochMs: atEpochMs + 1_000,
                    traceFilePath: path.join(tmpDirPath, `connect-${index}-trace.json`),
                    barrier: workerBarrier(tmpDirPath, 'connect'),
                    request: {
                        principalId,
                        generationId: `generation-${index}`,
                        connectionGenerationId: `ws-generation-${index}`,
                        publicationKey: null,
                        connectedAtEpochMs: atEpochMs + 1_000,
                        lastHeartbeatAtEpochMs: atEpochMs + 1_000,
                        expiresAtEpochMs: atEpochMs + 61_000,
                        actorPrincipalId: principalId,
                        actorSessionId: sessions[index],
                        requestId: requestIdFor(`worker-presence-connect-${index}`)
                    }
                }));
                const connected = await runBarrierWorkerPair(databaseUrl, connectInputs);
                connected.outputs.forEach(expectCompactWorkerOutput);
                assertIndependentBarrierWorkers(connected.traces);
                await expectPendingWorkerOutboxes({
                    sql: setupSql,
                    outputs: connected.outputs,
                    kind: 'group',
                    effects: ['group-presence-summary']
                });

                const heartbeatInputs: readonly WorkerInput[] = principals.map((principalId, index) => ({
                    command: 'group-presence-heartbeat',
                    scope,
                    groupId: groupRef.groupId,
                    sessionId: sessions[index],
                    atEpochMs: atEpochMs + 2_000,
                    traceFilePath: path.join(tmpDirPath, `heartbeat-${index}-trace.json`),
                    barrier: workerBarrier(tmpDirPath, 'heartbeat'),
                    request: {
                        principalId,
                        generationId: `generation-${index}`,
                        publicationKey: null,
                        lastHeartbeatAtEpochMs: atEpochMs + 2_000,
                        expiresAtEpochMs: atEpochMs + 62_000,
                        actorPrincipalId: principalId,
                        actorSessionId: sessions[index],
                        requestId: requestIdFor(`worker-presence-heartbeat-${index}`)
                    }
                }));
                const heartbeats = await runBarrierWorkerPair(databaseUrl, heartbeatInputs);
                heartbeats.outputs.forEach(expectCompactWorkerOutput);
                assertIndependentBarrierWorkers(heartbeats.traces);
                await expectPendingWorkerOutboxes({
                    sql: setupSql,
                    outputs: heartbeats.outputs,
                    kind: 'group',
                    effects: ['group-presence-summary']
                });

                const disconnectInputs: readonly WorkerInput[] = principals.map((principalId, index) => ({
                    command: 'group-presence-disconnect',
                    scope,
                    groupId: groupRef.groupId,
                    sessionId: sessions[index],
                    atEpochMs: atEpochMs + 3_000,
                    traceFilePath: path.join(tmpDirPath, `disconnect-${index}-trace.json`),
                    barrier: workerBarrier(tmpDirPath, 'disconnect'),
                    request: {
                        principalId,
                        generationId: `generation-${index}`,
                        disconnectedAtEpochMs: atEpochMs + 3_000,
                        actorPrincipalId: principalId,
                        actorSessionId: sessions[index],
                        requestId: requestIdFor(`worker-presence-disconnect-${index}`)
                    }
                }));
                const disconnected = await runBarrierWorkerPair(databaseUrl, disconnectInputs);
                disconnected.outputs.forEach(expectCompactWorkerOutput);
                assertIndependentBarrierWorkers(disconnected.traces);
                await expectPendingWorkerOutboxes({
                    sql: setupSql,
                    outputs: disconnected.outputs,
                    kind: 'group',
                    effects: ['group-presence-summary']
                });

                const repository = createGroupStateRepository(setupSql);
                for (const [index, sessionId] of sessions.entries()) {
                    expect(await repository.findPresenceEntry({ ...groupRef, sessionId })).toMatchObject({
                        value: {
                            principalId: principals[index],
                            generationId: `generation-${index}`,
                            status: 'disconnected',
                            disconnectedAtEpochMs: atEpochMs + 3_000
                        }
                    });
                }
            }
            finally {
                await cleanupRuntimeState(setupSql, scope.applicationId);
                await setupSql.end();
                await rm(tmpDirPath, { recursive: true, force: true });
            }
        },
        90_000
    );

    postgresIt(
        'admits exactly one independent contender for the last group member slot',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const leftSql = await createRuntimeStatePostgresSql(databaseUrl, 2);
            const rightSql = await createRuntimeStatePostgresSql(databaseUrl, 2);
            const scope = uniqueScope('group-last-slot-capacity');
            const groupRef: GroupRef = { ...scope, groupId: 'room-1' };
            const atEpochMs = Date.now();
            const contenderRequestIds = [
                requestIdFor('postgres-join-bob'),
                requestIdFor('postgres-join-carol')
            ];

            try {
                await createPostgresGroupRuntime({
                    sql: setupSql,
                    barrier: new GroupPresenceReadBarrier(1),
                    atEpochMs
                }).service.createGroup(scope, {
                    groupId: groupRef.groupId,
                    displayName: 'Last slot',
                    kind: 'room',
                    joinMode: 'open',
                    maxMembers: 2,
                    createdByPrincipalId: 'alice',
                    requestId: requestIdFor('postgres-create-last-slot')
                });

                const barrier = new GroupPresenceReadBarrier(2);
                const left = createPostgresAppInboxWorkerRuntime({
                    sql: leftSql,
                    serviceId: 'last-slot-left',
                    newLaneHeldRows: undefined,
                    atEpochMs: atEpochMs + 1_000,
                    beforeMutationTransaction: () => barrier.arrive(),
                    trace: createPostgresAppInboxWorkerTrace()
                });
                const right = createPostgresAppInboxWorkerRuntime({
                    sql: rightSql,
                    serviceId: 'last-slot-right',
                    newLaneHeldRows: undefined,
                    atEpochMs: atEpochMs + 1_001,
                    beforeMutationTransaction: () => barrier.arrive(),
                    trace: createPostgresAppInboxWorkerTrace()
                });
                const authorities = [
                    createPostgresAppInboxTestAuthority('bob', 'bob-session'),
                    createPostgresAppInboxTestAuthority('carol', 'carol-session')
                ] as const;
                await Promise.all([
                    left.authSessions.putSession(authorities[0]),
                    right.authSessions.putSession(authorities[1])
                ]);
                left.armBarrier();
                right.armBarrier();
                const contenderInputs = [
                    {
                        runtime: left,
                        authority: authorities[0],
                        type: AppInboxType.GROUP_JOIN,
                        data: {
                            scope,
                            groupId: groupRef.groupId,
                            request: {
                                actorPrincipalId: 'bob',
                                actorSessionId: 'bob-session',
                                requestId: contenderRequestIds[0]
                            }
                        }
                    },
                    {
                        runtime: right,
                        authority: authorities[1],
                        type: AppInboxType.GROUP_JOIN,
                        data: {
                            scope,
                            groupId: groupRef.groupId,
                            request: {
                                actorPrincipalId: 'carol',
                                actorSessionId: 'carol-session',
                                requestId: contenderRequestIds[1]
                            }
                        }
                    }
                ] as const;
                const results = await Promise.allSettled(
                    contenderInputs.map(async (input) => await runGroupAppInbox(input))
                );

                expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
                expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
                const rejected = results.find((result) => result.status === 'rejected');
                expect(rejected?.status === 'rejected' ? rejected.reason : undefined).toMatchObject({
                    message: expect.stringMatching(/capacity|full/i)
                });

                const repository = createGroupStateRepository(setupSql);
                const snapshot = await repository.readSnapshot(groupRef);
                expect(snapshot?.members.filter((member) => member.status === 'active')).toHaveLength(2);
                expect(
                    snapshot?.members.filter(
                        (member) => member.principalId === 'bob' || member.principalId === 'carol'
                    )
                ).toHaveLength(1);
                const terminalEvents = (await repository.listEvents(groupRef)).filter(
                    (event) =>
                        event.eventType === 'member-joined' &&
                        contenderRequestIds.includes(event.requestId ?? '')
                );
                expect(terminalEvents).toHaveLength(1);
                const acceptedRequestId = terminalEvents[0]?.requestId;
                const acceptedInput = contenderInputs.find(
                    (input) => input.data.request.requestId === acceptedRequestId
                );
                const receipt = acceptedInput
                    ? (
                        await repository.findIdempotentGroupMutationReceipt(
                            groupRef,
                            toGroupAppInboxStorageCommandId(
                                toAuthenticatedGroupAppInboxEnqueue(acceptedInput),
                                acceptedInput.authority.clientId
                            )
                        )
                    )?.receipt
                    : undefined;
                if (!receipt || !acceptedInput) {
                    throw new Error('Expected accepted last-slot receipt');
                }
                await assertMembershipWorkerOutbox(setupSql, groupRef, acceptedInput.authority.clientId, {
                    outboxIds: receipt.outboxIds,
                    domainStatus: receipt.outcome
                });
            }
            finally {
                await cleanupRuntimeState(setupSql, scope.applicationId);
                await Promise.all([setupSql.end(), leftSql.end(), rightSql.end()]);
            }
        },
        60_000
    );

    postgresIt(
        'advances 100 independent session heartbeats across two Postgres services ' +
            'without revising the group aggregate',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const leftSql = await createRuntimeStatePostgresSql(databaseUrl, 2);
            const rightSql = await createRuntimeStatePostgresSql(databaseUrl, 2);
            const scope = uniqueScope('group-heartbeat-100');
            const groupRef: GroupRef = { ...scope, groupId: 'room-1' };
            const atEpochMs = Date.now();
            const sessionCount = 100;

            try {
                const setup = createPostgresGroupRuntime({
                    sql: setupSql,
                    barrier: new GroupPresenceReadBarrier(1),
                    atEpochMs
                }).service;
                await setup.createGroup(scope, {
                    groupId: groupRef.groupId,
                    displayName: 'Heartbeat 100',
                    kind: 'room',
                    joinMode: 'open',
                    maxMembers: sessionCount + 1,
                    createdByPrincipalId: 'alice',
                    requestId: requestIdFor('postgres-heartbeat-create')
                });
                for (let index = 0; index < sessionCount; index += 1) {
                    const principalId = `member-${index}`;
                    await setup.upsertMember(scope, groupRef.groupId, principalId, {
                        status: 'active',
                        actorPrincipalId: principalId,
                        requestId: requestIdFor(`postgres-heartbeat-member-${index}`)
                    });
                    await setup.connectPresenceSession(scope, groupRef.groupId, `session-${index}`, {
                        principalId,
                        generationId: `generation-${index}`,
                        publicationKey: null,
                        connectionGenerationId: `ws-generation-${index}`,
                        connectedAtEpochMs: atEpochMs,
                        lastHeartbeatAtEpochMs: atEpochMs,
                        expiresAtEpochMs: atEpochMs + 60_000,
                        actorPrincipalId: principalId,
                        requestId: requestIdFor(`postgres-heartbeat-connect-${index}`)
                    });
                }

                const repository = createGroupStateRepository(setupSql);
                const groupBefore = await repository.findGroupEntry(groupRef);
                if (!groupBefore) {
                    throw new Error('Expected seeded heartbeat group');
                }
                const sessionRevisions = new Map<string, number>();
                for (let index = 0; index < sessionCount; index += 1) {
                    const sessionId = `session-${index}`;
                    const entry = await repository.findPresenceEntry({ ...groupRef, sessionId });
                    if (!entry) {
                        throw new Error(`Expected seeded session ${sessionId}`);
                    }
                    sessionRevisions.set(sessionId, entry.entry.revision);
                }

                const left = createPostgresAppInboxWorkerRuntime({
                    sql: leftSql,
                    serviceId: 'heartbeat-100-left',
                    newLaneHeldRows: undefined,
                    atEpochMs: atEpochMs + 1_000,
                    trace: createPostgresAppInboxWorkerTrace()
                });
                const right = createPostgresAppInboxWorkerRuntime({
                    sql: rightSql,
                    serviceId: 'heartbeat-100-right',
                    newLaneHeldRows: undefined,
                    atEpochMs: atEpochMs + 1_000,
                    trace: createPostgresAppInboxWorkerTrace()
                });
                const heartbeatRequestIds = Array.from({ length: sessionCount }, (_, index) => requestIdFor(`postgres-heartbeat-${index}`));
                const authorities = heartbeatRequestIds.map((_, index) => createPostgresAppInboxTestAuthority(`member-${index}`, `session-${index}`));
                await Promise.all(
                    authorities.map((authority, index) => (index % 2 === 0 ? left : right).authSessions.putSession(authority))
                );
                const starts = heartbeatRequestIds.map((requestId, index) =>
                    groupAppInboxStart({
                        runtime: index % 2 === 0 ? left : right,
                        authority: requireArrayEntry(authorities, index, 'heartbeat authority'),
                        type: AppInboxType.GROUP_PRESENCE_HEARTBEAT,
                        data: {
                            scope,
                            groupId: groupRef.groupId,
                            sessionId: `session-${index}`,
                            request: {
                                principalId: `member-${index}`,
                                generationId: `generation-${index}`,
                                publicationKey: null,
                                actorPrincipalId: `member-${index}`,
                                actorSessionId: `session-${index}`,
                                lastHeartbeatAtEpochMs: atEpochMs + 1_000,
                                expiresAtEpochMs: atEpochMs + 120_000,
                                requestId
                            }
                        }
                    })
                );
                const [leftResults, rightResults] = await Promise.all([
                    left.runUntilAllCompletion(starts.filter((_, index) => index % 2 === 0)),
                    right.runUntilAllCompletion(starts.filter((_, index) => index % 2 === 1))
                ]);
                const heartbeats = [...leftResults, ...rightResults]
                    .map(unwrapAppInboxResult)
                    .map(requireGroupMutationReceipt);
                expect(heartbeats).toHaveLength(sessionCount);

                const groupAfter = await repository.findGroupEntry(groupRef);
                expect(groupAfter?.entry.revision).toBe(groupBefore.entry.revision);
                for (let index = 0; index < sessionCount; index += 1) {
                    const sessionId = `session-${index}`;
                    const entry = await repository.findPresenceEntry({ ...groupRef, sessionId });
                    expect(entry?.entry.revision).toBe((sessionRevisions.get(sessionId) ?? -1) + 1);
                    expect(entry?.value).toMatchObject({
                        generationId: `generation-${index}`,
                        lastHeartbeatAtEpochMs: atEpochMs + 1_000,
                        expiresAtEpochMs: atEpochMs + 120_000
                    });
                }
                const terminalEvents = (await repository.listEvents(groupRef)).filter(
                    (event) =>
                        event.eventType === 'session-heartbeat' &&
                        heartbeatRequestIds.includes(event.requestId ?? '')
                );
                expect(terminalEvents).toHaveLength(sessionCount);
                expect(new Set(terminalEvents.map((event) => event.requestId)).size).toBe(sessionCount);

                const outboxIds = heartbeats.flatMap((receipt) => receipt.outboxIds);
                expect(outboxIds).toHaveLength(sessionCount);
                assertWorkerOutboxLifecycle({
                    entries: await readDirectResourceOutboxEntries(setupSql, outboxIds),
                    outputs: heartbeats.map((receipt) => ({
                        outboxIds: receipt.outboxIds,
                        domainStatus: receipt.outcome
                    })),
                    kind: 'group',
                    effects: ['group-presence-summary']
                });
            }
            finally {
                await cleanupRuntimeState(setupSql, scope.applicationId);
                await Promise.all([setupSql.end(), leftSql.end(), rightSql.end()]);
            }
        },
        120_000
    );

    postgresIt('isolates client expiry application pages before SQL limits and cursors', async () => {
        const sql = await createRuntimeStatePostgresSql(requireDatabaseUrl());
        const scopeStem = uniqueScope('client-expiry-page-isolation');
        const targetScope: StateScope = {
            ...scopeStem,
            applicationId: `${scopeStem.applicationId}-b-target`
        };
        const foreignScope: StateScope = {
            ...scopeStem,
            applicationId: `${scopeStem.applicationId}-a-foreign`
        };
        const targetSessionRef: ClientSessionRef = {
            ...targetScope,
            principalId: 'alice',
            clientInstanceId: 'browser',
            sessionId: 'target-page-session'
        };
        const foreignSessionRef: ClientSessionRef = {
            ...foreignScope,
            principalId: 'foreign-alice',
            clientInstanceId: 'foreign-browser',
            sessionId: 'foreign-page-session'
        };
        const atEpochMs = Date.now();
        let hasPrimaryFailure = false;

        try {
            await seedExpiredClientSession({ sql, scope: targetScope, sessionRef: targetSessionRef, atEpochMs });
            await seedExpiredClientSession({ sql, scope: foreignScope, sessionRef: foreignSessionRef, atEpochMs });
            const clientRepository = createClientStateRepository(sql);
            const foreignEntry = await clientRepository.findSessionEntry(foreignSessionRef);
            const foreignEvents = await clientRepository.listEvents(foreignSessionRef);
            expect(foreignEntry?.value).toMatchObject({ status: 'active', expiresAtEpochMs: atEpochMs - 1_000 });

            const repository = new BarrierPSqlRuntimeStateRepository(
                sql,
                new PrincipalReadBarrier(1),
                targetScope.applicationId
            );
            const keyPrefix = `app=${encodeClientStateStorageKeyPart(scopeStem.applicationId)}-`;
            const targetKey = clientStateSessionStorageKey(targetSessionRef);
            const foreignKey = clientStateSessionStorageKey(foreignSessionRef);
            expect(targetKey).not.toBe(foreignKey);
            const firstPage = await repository.findEntriesByPrefixPage(CLIENT_STATE_SESSIONS_NAMESPACE, keyPrefix, { limit: 1 });
            expect(firstPage.map((entry) => entry.key)).toEqual([targetKey]);
            const afterForeign = await repository.findEntriesByPrefixPage(CLIENT_STATE_SESSIONS_NAMESPACE, keyPrefix, { afterKey: foreignKey, limit: 1 });
            expect(afterForeign.map((entry) => entry.key)).toEqual([targetKey]);
            const afterTarget = await repository.findEntriesByPrefixPage(CLIENT_STATE_SESSIONS_NAMESPACE, keyPrefix, { afterKey: targetKey, limit: 1 });
            expect(afterTarget).toEqual([]);
            const targetPrefixPage = await repository.findEntriesByPrefixPage(CLIENT_STATE_SESSIONS_NAMESPACE, targetKey, { limit: 1 });
            expect(targetPrefixPage.map((entry) => entry.key)).toEqual([targetKey]);
            expect(await repository.findEntriesByPrefixPage(CLIENT_STATE_SESSIONS_NAMESPACE, `${targetKey}-absent`, { limit: 1 })).toEqual([]);
            expect(await repository.findEntriesByPrefixPage(CLIENT_STATE_SESSIONS_NAMESPACE, foreignKey, { limit: 1 })).toEqual([]);
            const unscopedRepository = new BarrierPSqlRuntimeStateRepository(sql, new PrincipalReadBarrier(1));
            const unscopedPage = await unscopedRepository.findEntriesByPrefixPage(CLIENT_STATE_SESSIONS_NAMESPACE, keyPrefix, { limit: 1 });
            expect(unscopedPage.map((entry) => entry.key)).toEqual([foreignKey]);
            expect(await clientRepository.findSessionEntry(foreignSessionRef)).toEqual(foreignEntry);
            expect(await clientRepository.listEvents(foreignSessionRef)).toEqual(foreignEvents);
        }
        catch (error) {
            hasPrimaryFailure = true;
            throw error;
        }
        finally {
            await cleanupPostgresPresenceClients({
                sql,
                applicationIds: [targetScope.applicationId, foreignScope.applicationId],
                clients: [sql],
                hasPrimaryFailure
            });
        }
    });

    postgresIt(
        'rebases client expiry CAS workers and preserves a concurrent reconnect',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const leftSql = await createRuntimeStatePostgresSql(databaseUrl);
            const rightSql = await createRuntimeStatePostgresSql(databaseUrl);
            const scope = uniqueScope('client-expiry-concurrency');
            const foreignScope = uniqueScope('zz-client-expiry-foreign');
            const atEpochMs = Date.now();
            const sessionRef: ClientSessionRef = {
                ...scope,
                principalId: 'alice',
                clientInstanceId: 'browser-1',
                sessionId: 'session-1'
            };
            const foreignSessionRef: ClientSessionRef = {
                ...foreignScope,
                principalId: 'foreign-alice',
                clientInstanceId: 'foreign-browser',
                sessionId: 'foreign-session'
            };
            const attempts: Promise<ClientMutationComputed | readonly ClientMutationComputed[]>[] = [];
            let hasPrimaryFailure = false;

            try {
                await seedExpiredClientSession({ sql: setupSql, scope, sessionRef, atEpochMs });
                await seedExpiredClientSession({
                    sql: setupSql,
                    scope: foreignScope,
                    sessionRef: foreignSessionRef,
                    atEpochMs
                });
                const repository = createClientStateRepository(setupSql);
                const foreignEntry = await repository.findSessionEntry(foreignSessionRef);
                const foreignEvents = await repository.listEvents(foreignSessionRef);
                expect(foreignEntry?.value).toMatchObject({
                    ...foreignSessionRef,
                    status: 'active',
                    generationId: 'generation-1',
                    expiresAtEpochMs: atEpochMs - 1_000
                });
                const expiryBarrier = new PrincipalReadBarrier(2);
                const leftExpiry = createPostgresClientService({
                    sql: leftSql,
                    barrier: expiryBarrier,
                    atEpochMs,
                    applicationId: scope.applicationId
                });
                const rightExpiry = createPostgresClientService({
                    sql: rightSql,
                    barrier: expiryBarrier,
                    atEpochMs,
                    applicationId: scope.applicationId
                });
                const firstAttempts = [
                    leftExpiry.expireExpiredSessions(atEpochMs),
                    rightExpiry.expireExpiredSessions(atEpochMs)
                ];
                attempts.push(...firstAttempts);
                const [leftFirstAttempt, rightFirstAttempt] = await Promise.allSettled(firstAttempts);
                if (!leftFirstAttempt || !rightFirstAttempt) {
                    throw new Error('Expected both client expiry attempts to settle');
                }
                if (leftFirstAttempt.status === 'rejected') {
                    expect(leftFirstAttempt.reason).toBeInstanceOf(RuntimeStateWriteConflictError);
                }
                if (rightFirstAttempt.status === 'rejected') {
                    expect(rightFirstAttempt.reason).toBeInstanceOf(RuntimeStateWriteConflictError);
                }
                const retryAttempts = [
                    leftFirstAttempt.status === 'fulfilled'
                        ? Promise.resolve(leftFirstAttempt.value)
                        : leftExpiry.expireExpiredSessions(atEpochMs),
                    rightFirstAttempt.status === 'fulfilled'
                        ? Promise.resolve(rightFirstAttempt.value)
                        : rightExpiry.expireExpiredSessions(atEpochMs)
                ];
                attempts.push(...retryAttempts);
                const [leftResults, rightResults] = await Promise.all(retryAttempts);
                if (!leftResults || !rightResults) {
                    throw new Error('Expected both client expiry result arrays');
                }
                const written = [...leftResults, ...rightResults];
                expect(written.length, JSON.stringify({ leftResults, rightResults })).toBe(1);
                expect(written).toMatchObject([{
                    outcome: 'write',
                    session: {
                        operation: 'update',
                        value: {
                            ...sessionRef,
                            generationId: 'generation-1',
                            status: 'expired'
                        }
                    }
                }]);
                expect(await repository.findSessionEntry(foreignSessionRef)).toEqual(foreignEntry);
                expect(await repository.listEvents(foreignSessionRef)).toEqual(foreignEvents);

                const session = await repository.findSession(sessionRef);
                const events = await repository.listEvents({
                    ...scope,
                    principalId: sessionRef.principalId
                });

                expect(session).toMatchObject({
                    status: 'expired',
                    disconnectedAtEpochMs: atEpochMs - 1_000,
                    disconnectReason: 'expired'
                });
                expect(events.filter((event) => event.eventType === 'session-expired')).toHaveLength(1);

                const reconnectRef: ClientSessionRef = {
                    ...scope,
                    principalId: 'bob',
                    clientInstanceId: 'browser-2',
                    sessionId: 'session-reconnect'
                };
                await seedExpiredClientSession({
                    sql: setupSql,
                    scope,
                    sessionRef: reconnectRef,
                    atEpochMs
                });
                const replaced = await repository.findSession(reconnectRef);
                const reconnectBarrier = new PrincipalReadBarrier(2);
                const reconnectExpiry = createPostgresClientService({
                    sql: leftSql,
                    barrier: reconnectBarrier,
                    atEpochMs,
                    applicationId: scope.applicationId
                });
                const reconnect = createPostgresClientService({
                    sql: rightSql,
                    barrier: reconnectBarrier,
                    atEpochMs: atEpochMs + 1,
                    applicationId: scope.applicationId
                });
                const reconnectRequest = {
                    generationId: 'generation-2',
                    connectionId: 'connection-2',
                    connectedAtEpochMs: atEpochMs + 1,
                    lastHeartbeatAtEpochMs: atEpochMs + 1,
                    expiresAtEpochMs: atEpochMs + 60_000,
                    requestId: requestIdFor('postgres-reconnect-generation-2')
                } as const;
                const reconnectAttempts = [
                    reconnectExpiry.expireExpiredSessions(atEpochMs),
                    reconnect.connectSession(
                        {
                            scope: scope,
                            principalId: reconnectRef.principalId,
                            clientInstanceId: reconnectRef.clientInstanceId,
                            sessionId: reconnectRef.sessionId,
                            request: reconnectRequest
                        }
                    )
                ];
                attempts.push(...reconnectAttempts);
                const [expiryAttempt, reconnectAttempt] = await Promise.allSettled(reconnectAttempts);
                if (!expiryAttempt || !reconnectAttempt) {
                    throw new Error('Expected both reconnect race attempts to settle');
                }
                if (expiryAttempt.status === 'rejected') {
                    expect(expiryAttempt.reason).toBeInstanceOf(RuntimeStateWriteConflictError);
                    const expiryRetry = reconnectExpiry.expireExpiredSessions(atEpochMs);
                    attempts.push(expiryRetry);
                    await expiryRetry;
                }
                if (reconnectAttempt.status === 'rejected') {
                    expect(reconnectAttempt.reason).toBeInstanceOf(RuntimeStateWriteConflictError);
                    const reconnectRetry = reconnect.connectSession(
                        {
                            scope: scope,
                            principalId: reconnectRef.principalId,
                            clientInstanceId: reconnectRef.clientInstanceId,
                            sessionId: reconnectRef.sessionId,
                            request: reconnectRequest
                        }
                    );
                    attempts.push(reconnectRetry);
                    await reconnectRetry;
                }
                const reconnected = await repository.findSession(reconnectRef);
                expect(reconnected).toMatchObject({
                    status: 'active',
                    generationId: 'generation-2',
                    connectionId: 'connection-2'
                });
                expect(reconnected!.generationVersion).toBeGreaterThan(replaced!.generationVersion);
                expect(await repository.findSessionEntry(foreignSessionRef)).toEqual(foreignEntry);
                expect(await repository.listEvents(foreignSessionRef)).toEqual(foreignEvents);
            }
            catch (error) {
                hasPrimaryFailure = true;
                throw error;
            }
            finally {
                await Promise.allSettled(attempts);
                await cleanupPostgresPresenceClients({
                    sql: setupSql,
                    applicationIds: [scope.applicationId, foreignScope.applicationId],
                    clients: [setupSql, leftSql, rightSql],
                    hasPrimaryFailure
                });
            }
        },
        60_000
    );

    postgresIt(
        'rebases two group expiry CAS workers and writes one durable disconnect event',
        async () => {
            const databaseUrl = requireDatabaseUrl();
            const setupSql = await createRuntimeStatePostgresSql(databaseUrl);
            const leftSql = await createRuntimeStatePostgresSql(databaseUrl);
            const rightSql = await createRuntimeStatePostgresSql(databaseUrl);
            const scope = uniqueScope('group-expiry-concurrency');
            const atEpochMs = Date.now();
            const groupRef: GroupRef = {
                ...scope,
                groupId: 'room-1'
            };
            const sessionId = 'session-1';

            try {
                await seedExpiredGroupPresenceSession({
                    sql: setupSql,
                    scope,
                    groupRef,
                    sessionId,
                    atEpochMs
                });
                const expiryBarrier = new GroupPresenceReadBarrier(2);
                const firstAttempts = await Promise.allSettled([
                    createPostgresGroupRuntime({
                        sql: leftSql,
                        barrier: expiryBarrier,
                        atEpochMs,
                        barrierNamespace: 'group-state:sessions',
                        applicationId: scope.applicationId,
                        attemptCount: 1
                    }).maintenance.expireExpiredPresenceSessions(atEpochMs),
                    createPostgresGroupRuntime({
                        sql: rightSql,
                        barrier: expiryBarrier,
                        atEpochMs,
                        barrierNamespace: 'group-state:sessions',
                        applicationId: scope.applicationId,
                        attemptCount: 1
                    }).maintenance.expireExpiredPresenceSessions(atEpochMs)
                ]);
                const conflictedIndex = firstAttempts.findIndex((result) => result.status === 'rejected');
                expect(conflictedIndex).not.toBe(-1);
                const retryResults = await createPostgresGroupRuntime({
                    sql: conflictedIndex === 0 ? leftSql : rightSql,
                    barrier: new GroupPresenceReadBarrier(1),
                    atEpochMs,
                    barrierNamespace: 'group-state:sessions',
                    applicationId: scope.applicationId,
                    attemptCount: 2
                }).maintenance.expireExpiredPresenceSessions(atEpochMs);
                const firstWritten = firstAttempts.flatMap(
                    (result) => result.status === 'fulfilled' ? result.value : []
                );
                expect(firstWritten.length + retryResults.length).toBe(1);

                const repository = createGroupStateRepository(setupSql);
                const session = await repository.findPresenceSession({
                    ...groupRef,
                    sessionId
                });
                const events = await repository.listEvents(groupRef);

                expect(session).toBeUndefined();
                expect(
                    events.filter(
                        (event) => event.eventType === 'session-disconnected' && event.reason === 'expired'
                    )
                ).toHaveLength(1);
            }
            finally {
                await cleanupRuntimeState(setupSql, scope.applicationId);
                await Promise.all([setupSql.end(), leftSql.end(), rightSql.end()]);
            }
        },
        60_000
    );

    postgresIt(
        'isolates absent and explicit sentinel workspaces ' +
            'at the live group repository and event boundaries',
        async () => {
            const sql = await createRuntimeStatePostgresSql(requireDatabaseUrl());
            const applicationId = uniqueScope('group-scope-key-isolation').applicationId;
            const absentGroup = groupFixture(
                {
                    applicationId,
                    workspaceId: 'workspace-default',
                    groupId: 'shared-group'
                },
                'Absent workspace',
                Date.now()
            );
            const explicitSentinelGroup = groupFixture(
                {
                    applicationId,
                    workspaceId: '_',
                    groupId: 'shared-group'
                },
                'Explicit sentinel workspace',
                Date.now()
            );

            try {
                const repository = createGroupStateRepository(sql);
                await repository.putGroup(absentGroup);
                await repository.putGroup(explicitSentinelGroup);

                expect(await repository.findGroup(absentGroup)).toEqual(absentGroup);
                expect(await repository.findGroup(explicitSentinelGroup)).toEqual(explicitSentinelGroup);
                expect(
                    await repository.listGroups({
                        applicationId,
                        workspaceId: 'workspace-default'
                    })
                ).toEqual([absentGroup]);
                expect(
                    await repository.listGroups({
                        applicationId,
                        workspaceId: '_'
                    })
                ).toEqual([explicitSentinelGroup]);

                const eventStore = new PSqlGroupStateEventRepository(sql);
                const eventEpochMs = Date.now();
                const eventFor = (ref: GroupRef, reason: string, snapshotVersion: number): GroupEvent => ({
                    applicationId: ref.applicationId,
                    workspaceId: ref.workspaceId,
                    groupId: ref.groupId,
                    eventId: 'shared-event',
                    eventType: 'group-updated',
                    snapshotVersion,
                    causalRevision: {
                        groupRevision: snapshotVersion,
                        presenceRevision: 0
                    },
                    occurredAtEpochMs: eventEpochMs + snapshotVersion,
                    actor: {
                        kind: 'service',
                        serviceId: 'postgres-group-event-key-test'
                    },
                    reason,
                    traceId: null,
                    requestId: null,
                    payload: {}
                });
                const absentEvent = eventFor(absentGroup, 'absent', 1);
                const explicitSentinelEvent = eventFor(explicitSentinelGroup, 'explicit-sentinel', 2);
                await eventStore.appendGroupEvent(absentEvent);
                await eventStore.appendGroupEvent(explicitSentinelEvent);
                expect(await eventStore.listGroupEvents(absentGroup)).toEqual([absentEvent]);
                expect(await eventStore.listRecentGroupEvents(absentGroup, {})).toEqual([absentEvent]);
                expect(
                    (
                        await eventStore.listGroupEventPage(absentGroup, {
                            limit: 10
                        })
                    ).events
                ).toEqual([absentEvent]);
                expect(await eventStore.listGroupEvents(explicitSentinelGroup)).toEqual([
                    explicitSentinelEvent
                ]);
                expect(await eventStore.listRecentGroupEvents(explicitSentinelGroup, {})).toEqual([
                    explicitSentinelEvent
                ]);
                expect(
                    (
                        await eventStore.listGroupEventPage(explicitSentinelGroup, {
                            limit: 10
                        })
                    ).events
                ).toEqual([explicitSentinelEvent]);
            }
            finally {
                await cleanupRuntimeState(sql, applicationId);
                await sql.end();
            }
        },
        60_000
    );
});

function createClientStateRepository(sql: PSqlSql): ClientStateRepository {
    return new ClientStateRepository(
        new PSqlRuntimeStateRepository(sql),
        new PSqlClientStateEventRepository(sql)
    );
}

function createGroupStateRepository(sql: PSqlSql): GroupStateRepository {
    return new GroupStateRepository(
        new PSqlRuntimeStateRepository(sql),
        new PSqlGroupStateEventRepository(sql)
    );
}

function createGroupStateEventRepository(
    runtimeRepository: RuntimeStateOptimisticTransactionalRepositoryLike
): PSqlGroupStateEventRepository {
    if (!(runtimeRepository instanceof PSqlRuntimeStateRepository)) {
        throw new TypeError('PostgreSQL group tests require PSqlRuntimeStateRepository');
    }
    return new PSqlGroupStateEventRepository(runtimeRepository.sql);
}

function groupFixture(ref: GroupRef, displayName: string, atEpochMs: number): Group {
    const audit: AuditStamp = {
        atEpochMs,
        actor: { kind: 'service', serviceId: 'postgres-group-key-test' },
        reason: null,
        traceId: null,
        requestId: null
    };
    return createTestGroup({
        ...ref,
        displayName,
        activeMemberCount: 1,
        ownerPrincipalId: 'alice',
        snapshotVersion: 1,
        metadataVersion: 1,
        rosterVersion: 1,
        presenceVersion: 0,
        created: audit,
        updated: audit
    });
}

function uniqueScope(prefix: string, nonce = crypto.randomUUID()): StateScope {
    return {
        applicationId: `${prefix}-${nonce}`,
        workspaceId: 'workspace-1'
    };
}

function requireDatabaseUrl(): string {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
        throw new Error('DATABASE_URL is required when RALLAR_POSTGRES_INTEGRATION=1');
    }
    return databaseUrl;
}
