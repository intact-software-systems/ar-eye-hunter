import { spyOn, test } from 'bun:test';
import assert from 'node:assert/strict';

import {
    createDefaultPSqlALInboundRuntimeStores,
    createDefaultPSqlALOutboundRuntimeStores
} from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { AppInboxReservationClient } from '@shared-server/rallar-system/app-inbox/client/app-inbox-reservation-client.ts';
import { AppInboxResultWaiter } from '@shared-server/rallar-system/app-inbox/client/app-inbox-result-waiter.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    connectCommand,
    disconnectCommand,
    TEST_SCOPE
} from '../../../../packages/tests/shared-server/rallar-system/client-state/client-mutation-compute-test-fixtures.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/client-state/test-disconnected-session-retention.ts';
import {
    createApiV1MutationRuntime,
    type ApiV1MutationRuntime
} from '../../src/composition/create-api-v1-mutation-runtime.ts';
import { createApiV1TestQueueResilience } from '../api-v1-test-queue-resilience.ts';
import { API_V1_TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from '../api-v1-test-ws-outbound-admission-namespace.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import {
    activeMemberFixture,
    groupFixture,
    presenceSessionFixture
} from '../db/pglite-state-mutation-test-runtime.ts';

const AUDIENCE_REF: GroupRef = { ...TEST_SCOPE, groupId: 'audience-room' };
const SESSION_EXPIRES_AT_EPOCH_MS = Date.parse('2999-01-01T00:00:00.000Z');

test('mutation runtime keeps one database identity and performs no construction query', () => {
    const databaseProbe = createDatabaseProbe();
    const mutation = createProbedMutationRuntime(databaseProbe.database);

    assert.equal(mutation.runtimeStateRepository.sql, databaseProbe.database);
    assert.equal(mutation.queueBox.resourceInbox, mutation.resourceInboxRepository);
    assert.equal(databaseProbe.queryCount(), 0);
    assert.equal(databaseProbe.transactionCount(), 0);
});

test('mutation runtime reads a current room through the database whose statements end, and through no other', async () => {
    const database = createDatabaseProbe();
    const endingReads = createDatabaseProbe();
    const mutation = createProbedMutationRuntime(database.database, endingReads.database);

    await assert.rejects(mutation.groupStateService.readCurrentSnapshot(AUDIENCE_REF), /query not expected/u);

    assert.deepEqual({ ending: endingReads.queryCount(), other: database.queryCount() }, { ending: 1, other: 0 });
});

test('the mutation runtime counts every frame its WebSocket server sends in the egress bytes', () => {
    const { webSocketServer, groupFormationMetrics } = createProbedMutationRuntime(createDatabaseProbe().database);
    webSocketServer.registerConnection(
        new ConnectionContext({ id: 'session-1', socket: { readyState: 1, send: () => -1, close: () => undefined } }),
        1
    );
    const encoded = webSocketServer.encode({ route: { topicId: 'al-control' } });

    webSocketServer.sendEncoded('session-1', encoded);

    assert.deepEqual(groupFormationMetrics.readMetrics().wsEgressBytesByTopicId, {
        'al-control': encoded.sentFrame.byteLength
    });
});

/** One status batch per tick covers every waiter of the process only while they all read through one entries repository. */
test('mutation runtime gives every AppInbox service it composes the one entries repository of its queue', () => {
    const mutation = createProbedMutationRuntime(createDatabaseProbe().database);
    const services = createComposedInboxServices(mutation);

    for (const [name, service] of Object.entries(services)) {
        const ports = readAppInboxEntryPorts(service);
        assert.ok(ports.length > 0, `${name} composes no AppInbox client`);
        for (const port of ports) {
            assert.equal(port, mutation.resourceInboxRepository.entries, name);
        }
    }
    assert.equal(mutation.queueBox.resourceInbox.entries, mutation.resourceInboxRepository.entries);
});

test('the client inbox service reads audience groups through the runtime\'s membership cache: a disconnect after a warm read probes only', async () => {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    try {
        const mutation = createProbedMutationRuntime(lifecycle.database);
        await mutation.groupsRepository.putGroup({
            ...groupFixture(AUDIENCE_REF, 'Audience room'),
            activeMemberCount: 2
        });
        await mutation.groupsRepository.putMember(activeMemberFixture(AUDIENCE_REF, 'alice', 'owner'));
        await mutation.groupsRepository.putMember(activeMemberFixture(AUDIENCE_REF, 'bob', 'member'));
        const { clientStateService } = mutation.createAppClientInboxService(createInboxServiceFactoryInput(mutation));
        const versionedReads = spyOn(mutation.runtimeStateRepository, 'readRuntimeStateBatchWithVersion');
        const versionProbes = spyOn(mutation.runtimeStateRepository, 'readRuntimeStateBatchVersions');

        await clientStateService.read(connectCommand());

        assert.equal(mutation.groupMembershipCache.size(), 1);
        assert.deepEqual({ reads: versionedReads.mock.calls.length, probes: versionProbes.mock.calls.length }, {
            reads: 1,
            probes: 0
        });
        await mutation.groupsRepository.putPresenceSession(
            presenceSessionFixture(AUDIENCE_REF, SESSION_EXPIRES_AT_EPOCH_MS)
        );
        versionedReads.mockClear();
        versionProbes.mockClear();

        const disconnect = await clientStateService.read(disconnectCommand());

        assert.deepEqual(disconnect.audienceGroupMemberships.map((membership) => membership.group.groupId), [
            AUDIENCE_REF.groupId
        ]);
        assert.deepEqual({ reads: versionedReads.mock.calls.length, probes: versionProbes.mock.calls.length }, {
            reads: 0,
            probes: 1
        });
    }
    finally {
        await lifecycle.close();
    }
});

function createProbedMutationRuntime(database: PSqlSql, endingReadDatabase = database): ApiV1MutationRuntime {
    return createApiV1MutationRuntime({
        database,
        endingReadDatabase,
        serviceId: 'api-test',
        wsOutboundAdmissionNamespace: API_V1_TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
        authCredentialSecret: 'a'.repeat(32),
        maxConcurrentPasswordDerivations: 1,
        nowEpochMs: () => 1_000,
        timing: () => {},
        appInboxOptions: { nowEpochMs: () => 1_000 },
        appInboxNewLaneConcurrency: 1,
        appInboxNewLaneHeldRows: 4,
        appInboxFinishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS,
        roomOwnedAppDataBindings: [],
        groupCapacity: { defaultMaxMembers: 10 },
        groupCurrentSnapshotCacheMaxEntries: 512,
        groupFormationRecomputeDebounceMs: 250,
        groupFormationRecomputeMaxWaitMs: 1_000,
        adminClientIds: ['admin-1'],
        crdtPolicies: [{ documentType: '*', rollout: 'disabled' }],
        resilience: {
            inbox: createApiV1TestQueueResilience(),
            outbox: createApiV1TestQueueResilience(),
            appOutbox: createApiV1TestQueueResilience()
        },
        appInboxCompletionNotices: undefined
    });
}

/** Every AppInbox service the mutation runtime composes, built as the middleware builds them. */
function createComposedInboxServices(mutation: ApiV1MutationRuntime): Readonly<Record<string, object>> {
    const factoryInput = createInboxServiceFactoryInput(mutation);
    return {
        groupState: mutation.createGroupStateInboxService(factoryInput),
        appClient: mutation.createAppClientInboxService(factoryInput),
        appAuth: mutation.createAppAuthInboxService(factoryInput),
        appAdmin: mutation.createAppAdminInboxService(factoryInput),
        appCrdt: mutation.createAppCrdtInboxService(factoryInput)
    };
}

/** The input the middleware gives each AppInbox service factory, over the mutation runtime's queue. */
function createInboxServiceFactoryInput(mutation: ApiV1MutationRuntime) {
    const engine = new InboxOutboxEngine();
    const inboxQueueReader = new InboxQueueReader(mutation.queueBox, {
        ...mutation.appInboxDequeueOptions,
        flightEntryListener: (settlement) => engine.retainSettlingWork(InboxQueueReader.INBOX_ENQUEUE_TYPE, settlement)
    });
    const outboxQueueReader = new OutboxQueueReader(mutation.queueBox);
    const wsQBoxServerService = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        inboundStores: createDefaultPSqlALInboundRuntimeStores({ repository: mutation.runtimeStateRepository }),
        outboundStores: createDefaultPSqlALOutboundRuntimeStores({
            repository: mutation.runtimeStateRepository,
            decodePrepared: decodeWsQueueBoxServerPreparedMessage
        }),
        queueEngine: engine,
        outbox: mutation.queueBox,
        socket: mutation.webSocketServer,
        name: 'composition-test',
        readAuthenticatedConnectionScope: () => undefined
    });
    return {
        inboxQueueReader,
        outboxQueueReader,
        wsQBoxServerService,
        appInboxResilience: mutation.resilience.inbox,
        appOutboxResilience: mutation.resilience.appOutbox,
        wakeQueueEngine: () => {}
    };
}

/** The entries ports of every result waiter and reservation client a service holds, directly or in its command client. */
function readAppInboxEntryPorts(service: object): readonly object[] {
    const held = Object.values(service)
        .filter(isHeldObject)
        .flatMap((value) => [value, ...Object.values(value).filter(isHeldObject)]);
    return held.flatMap((value) => {
        if (value instanceof AppInboxResultWaiter) {
            return [Reflect.get(value, 'statusRepository')];
        }
        if (value instanceof AppInboxReservationClient) {
            return [Reflect.get(value, 'repository')];
        }
        return [];
    });
}

interface DatabaseProbe {
    readonly database: PSqlSql;
    queryCount(): number;
    transactionCount(): number;
}

function createDatabaseProbe(): DatabaseProbe {
    let queries = 0;
    let transactions = 0;
    function query<T>(
        _strings: TemplateStringsArray,
        ..._values: readonly PSqlParameter[]
    ): Promise<T>;
    function query(_values: readonly PSqlParameter[]): object;
    function query(
        _input: TemplateStringsArray | readonly PSqlParameter[],
        ..._values: readonly PSqlParameter[]
    ): never {
        queries += 1;
        throw new Error('query not expected');
    }
    const database: PSqlSql = Object.assign(
        query,
        {
            begin<T>(_operation: (transaction: PSqlSql) => Promise<T>): Promise<T> {
                transactions += 1;
                return Promise.reject(new Error('transaction not expected'));
            }
        }
    );

    return {
        database,
        queryCount: () => queries,
        transactionCount: () => transactions
    };
}

function isHeldObject(value: object | null): value is object {
    return typeof value === 'object' && value !== null;
}
