import { expect, it, vi } from 'vitest';

import { AppInboxType, toAppInboxCompletionAwaitability } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type {
    ClientMutationWritten,
    ClientStateService,
    ClientStateWritten
} from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { createClientStateService } from '@shared-server/rallar-system/client-state/client-state-service.ts';
import type { WsConnectionHolderLeaseReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import { createWsConnectionHolderRecordReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import {
    toAuthorisedWsClientConnectEnqueue,
    toAuthorisedWsClientConnection,
    toAuthorisedWsClientDisconnectEnqueue,
    type ToAuthorisedWsClientConnectionInput
} from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import {
    decodeAuthorisedWsClientMutationResult,
    type AuthorisedWsClientMutationResult
} from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-result-codec.ts';
import {
    CLIENT_STATE_SESSIONS_NAMESPACE,
    CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE,
    CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE
} from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import {
    GROUPS_NAMESPACE,
    MEMBERS_NAMESPACE
} from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import type {
    RuntimeStateReadBatchSelection,
    RuntimeStateReadBatchSelector
} from '@shared-server/runtime-state/read-batch/runtime-state-read-batch.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { AuditStamp, GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { DEFAULT_STATE_APPLICATION_ID, DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createTestGroup } from '../../../create-test-group.ts';
import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createAppInboxTestResilience, TestResourceInbox, TestResourceInboxResults } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { readCompletedAppInboxResult } from '../app-inbox/test-support/read-completed-app-inbox-result.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { putAuthorisedWsTestTicket } from './authorised-ws-test-ticket.ts';
import { TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from './client-state-test-runtime.ts';
import {
    LIVE_WS_CONNECTION_HOLDER_LEASES,
    TEST_WS_CONNECTION_HOLDER_ID,
    toTestWsConnectionHolderLease
} from './connection-holder/test-support/test-ws-connection-holder.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from './test-disconnected-session-retention.ts';

const CONNECT_TRACE_ID = 'trace-app-client-inbox-authorised-ws';

const SERVICE_ID = 'server-12345678';
const HOLDER_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_HOLDER_ID = '00000000-0000-4000-8000-0000000000b2';
/** The number of the ticket a test's one closed connection opens with, which its close carries. */
const TICKET_GENERATION_VERSION = 11;
const AUDIENCE_SCOPE = { applicationId: 'ar-eye-hunter', workspaceId: 'default' } as const;

const groupSnapshotValidationCounts = vi.hoisted(() => new Map<string, number>());
const clientMutationReadAssertions = vi.hoisted(() => ({ count: 0 }));

vi.mock(
    '@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation-read.ts',
    async (importOriginal) => {
        const original: typeof import('@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation-read.ts') =
            await importOriginal();
        return {
            ...original,
            assertClientMutationRead: (...input: Parameters<typeof original.assertClientMutationRead>) => {
                clientMutationReadAssertions.count += 1;
                original.assertClientMutationRead(...input);
            }
        };
    }
);

vi.mock('@shared/api/authoritative-state-validation.ts', async (importOriginal) => {
    const original: typeof import('@shared/api/authoritative-state-validation.ts') = await importOriginal();
    const countValidation = (snapshot: GroupSnapshot): void => {
        const groupId = snapshot.group.groupId;
        groupSnapshotValidationCounts.set(groupId, (groupSnapshotValidationCounts.get(groupId) ?? 0) + 1);
    };
    return {
        ...original,
        validateAuthoritativeGroupSnapshot: (
            ...[snapshot, scope]: Parameters<typeof original.validateAuthoritativeGroupSnapshot>
        ) => {
            original.validateAuthoritativeGroupSnapshot(snapshot, scope);
            countValidation(snapshot);
        },
        validateAuthoritativeGroupSnapshotList: (
            ...[snapshots, scope]: Parameters<typeof original.validateAuthoritativeGroupSnapshotList>
        ) => {
            original.validateAuthoritativeGroupSnapshotList(snapshots, scope);
            snapshots.forEach(countValidation);
        }
    };
});

it('awaits only the authorised websocket connect, which its upgrade route waits for', () => {
    // A cross-server relay never notifies a fire-and-forget completion, so a waiter on one
    // would return only on its safety tick; production enqueues these types without waiting.
    for (const type of [AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT, AppInboxType.CLIENT_EXPIRED_SESSIONS]) {
        expect(toAppInboxCompletionAwaitability(type), type).toBe('fire-and-forget');
    }
    expect(toAppInboxCompletionAwaitability(AppInboxType.CLIENT_AUTHORISED_WS_CONNECT)).toBe('awaitable');
});

it('stores the enqueuing process as the connect\'s holder, under the resource id of its generation', () => {
    const authSession = issuedSession('alice', 'alice-ws-session');

    const enqueue = toAuthorisedWsClientConnectEnqueue({
        authSession,
        generationId: 'generation:1',
        ticketDigest: 'ticket-digest',
        holderId: HOLDER_ID,
        traceId: CONNECT_TRACE_ID,
        input: { applicationId: 'ar-eye-hunter', workspaceId: 'default' }
    });

    expect(enqueue.resourceId).toBe(
        'authorised-ws-connect:ar-eye-hunter:default:alice:alice:alice-ws-session:generation%3A1'
    );
    expect(enqueue.data).toEqual({
        connection: toAuthorisedWsClientConnection({
            authSession,
            generationId: 'generation:1',
            input: { applicationId: 'ar-eye-hunter', workspaceId: 'default' }
        }),
        ticketDigest: 'ticket-digest',
        holderId: HOLDER_ID
    });
});

it('keys a clean close and a server-lost close of one generation apart, each by its session, generation and reason', () => {
    const connection = toAuthorisedWsClientConnection({
        authSession: issuedSession('alice', 'alice-ws:session'),
        generationId: 'generation-1'
    });
    const close = { connection, generationVersion: TICKET_GENERATION_VERSION, disconnectedAtEpochMs: 1_700_000_030_000 };

    const clean = toAuthorisedWsClientDisconnectEnqueue({ ...close, reason: 'socket-closed' });
    const lost = toAuthorisedWsClientDisconnectEnqueue({ ...close, reason: 'server-lost' });

    expect(clean.resourceId).toBe('authorised-ws-disconnect:alice-ws%3Asession:generation-1:socket-closed');
    expect(lost.resourceId).toBe('authorised-ws-disconnect:alice-ws%3Asession:generation-1:server-lost');
});

it('stores one server-lost close of a generation however many servers enqueue it', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const runtimeRepository = new FakeRuntimeStateRepository();
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const [first, second] = ['server-aaaaaaaa', 'server-bbbbbbbb'].map((serviceId) =>
        createAuthorisedWsService({ database, queue, reader, results, runtimeRepository, serviceId })
    ) as [AppClientInboxService, AppClientInboxService];
    const close = {
        connection: toAuthorisedWsClientConnection({ authSession: issuedSession('alice', 'alice-ws-session'), generationId: 'g1' }),
        generationVersion: TICKET_GENERATION_VERSION,
        disconnectedAtEpochMs: 1_700_000_030_000,
        reason: 'server-lost'
    };

    const stored = await first.enqueueAuthorisedWsClientDisconnect(close);
    const again = await second.enqueueAuthorisedWsClientDisconnect(close);

    expect(again).toEqual(stored);
    expect(await queue.readEntries()).toEqual([stored]);
});

it('consumes the upgrade ticket in the connect transaction so a replayed ticket is rejected and writes nothing', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({ database, queue, reader, results, runtimeRepository });
    const ticketDigest = await putAuthorisedWsTestTicket(authSessions, { session: authSession, generationVersion: 1 });

    const connects = [
        service.writeAuthorisedWsClientConnect({
            authSession,
            generationId: 'generation-1',
            ticketDigest,
            holderId: TEST_WS_CONNECTION_HOLDER_ID,
            traceId: CONNECT_TRACE_ID
        }),
        service.writeAuthorisedWsClientConnect({
            authSession,
            generationId: 'generation-2',
            ticketDigest,
            holderId: TEST_WS_CONNECTION_HOLDER_ID,
            traceId: CONNECT_TRACE_ID
        })
    ];
    await queue.waitForEntryCount(2);
    const [first, replay] = await drainUntilSettled(reader, connects);

    const outcomes = [first, replay].map((result) => result.right?.status).toSorted();
    expect(outcomes).toEqual(['ok', 'ticket-rejected']);
    expect(await authSessions.readWebSocketTicketByDigestEntry(ticketDigest)).toEqual({
        value: undefined,
        expiredEntry: undefined
    });
    const snapshot = await createClientStateService({
        runtimeRepository,
        clientStateEventStore: database.clientEventStore,
        serviceId: SERVICE_ID
    }).readSnapshot({ applicationId: DEFAULT_STATE_APPLICATION_ID, workspaceId: DEFAULT_STATE_WORKSPACE_ID, principalId: 'alice' });
    expect(snapshot?.activeSessions).toHaveLength(1);
});

it('records a completed connect under the holder its command names, and under no other', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({ database, queue, reader, results, runtimeRepository });
    const connectInput = { authSession, generationId: 'generation-recorded', input: AUDIENCE_SCOPE } as const;

    const connected = await connectAuthorisedWs({ queue, reader, service }, {
        ...connectInput,
        ticketDigest: await putAuthorisedWsTestTicket(authSessions, { session: authSession, generationVersion: 1 })
    });

    expect(connected.right?.status).toBe('ok');
    expect(await readHeldConnections(runtimeRepository, TEST_WS_CONNECTION_HOLDER_ID)).toEqual([
        toAuthorisedWsClientConnection(connectInput)
    ]);
    expect(await readHeldConnections(runtimeRepository, OTHER_HOLDER_ID)).toEqual([]);
});

it('records the enqueuing process as holder when another server\'s worker runs the connect', async () => {
    const queue = new TestResourceInbox();
    const enqueuingReader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const workerReader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const enqueuing = createAuthorisedWsService({ database, queue, reader: enqueuingReader, results, runtimeRepository });
    createAuthorisedWsService({ database, queue, reader: workerReader, results, runtimeRepository, serviceId: 'server-87654321' });

    const pending = enqueuing.writeAuthorisedWsClientConnect({
        authSession,
        generationId: 'generation-elsewhere',
        ticketDigest: await putAuthorisedWsTestTicket(authSessions, { session: authSession, generationVersion: 1 }),
        holderId: TEST_WS_CONNECTION_HOLDER_ID,
        traceId: CONNECT_TRACE_ID
    });
    await queue.waitForEntryCount(1);
    const [connected] = await drainUntilSettled(workerReader, [pending]);

    expect(connected?.right?.status).toBe('ok');
    expect((await readHeldConnections(runtimeRepository, TEST_WS_CONNECTION_HOLDER_ID)).map((connection) => connection.generationId))
        .toEqual(['generation-elsewhere']);
    expect(await readHeldConnections(runtimeRepository, OTHER_HOLDER_ID)).toEqual([]);
});

it('answers a connect whose holder holds no live lease inactive, spending its ticket and writing no presence', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const holderLeases: WsConnectionHolderLeaseReader = {
        readHolderLeases: async (holderIds) => holderIds.map((holderId) => toTestWsConnectionHolderLease(holderId, 'lapsed'))
    };
    const service = createAuthorisedWsService({ database, queue, reader, results, runtimeRepository, holderLeases });
    const ticketDigest = await putAuthorisedWsTestTicket(authSessions, { session: authSession, generationVersion: 1 });

    const fenced = await connectAuthorisedWs({ queue, reader, service }, { authSession, generationId: 'generation-fenced', ticketDigest });
    const again = await connectAuthorisedWs({ queue, reader, service }, { authSession, generationId: 'generation-again', ticketDigest });

    expect(fenced.right?.status).toBe('inactive');
    expect(again.right?.status).toBe('ticket-rejected');
    expect(await runtimeRepository.findAllEntries(CLIENT_STATE_SESSIONS_NAMESPACE)).toEqual([]);
    expect(await runtimeRepository.findAllEntries(CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE)).toEqual([]);
    expect(await readHeldConnections(runtimeRepository, TEST_WS_CONNECTION_HOLDER_ID)).toEqual([]);
});

it('records the holder of every completed connect, also one whose later ticket replaces a generation with a later start', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({ database, queue, reader, results, runtimeRepository });
    const now = Date.now();

    const later = await connectAuthorisedWs({ queue, reader, service }, {
        authSession,
        generationId: 'generation-later',
        ticketDigest: await putAuthorisedWsTestTicket(authSessions, { session: authSession, ticket: 'later-ticket', generationVersion: 1 }),
        input: { ...AUDIENCE_SCOPE, connectedAtEpochMs: now }
    });
    const earlier = await connectAuthorisedWs({ queue, reader, service }, {
        authSession,
        generationId: 'generation-earlier',
        ticketDigest: await putAuthorisedWsTestTicket(authSessions, { session: authSession, ticket: 'earlier-ticket', generationVersion: 2 }),
        input: { ...AUDIENCE_SCOPE, connectedAtEpochMs: now - 10_000 }
    });

    expect([later.right?.status, earlier.right?.status]).toEqual(['ok', 'ok']);
    expect(requireRightSnapshot(earlier).activeSessions.map((session) => session.generationId)).toEqual(['generation-earlier']);
    expect((await readHeldConnections(runtimeRepository, TEST_WS_CONNECTION_HOLDER_ID)).map((connection) => connection.generationId))
        .toEqual(['generation-earlier', 'generation-later']);
});

it('releases the holder record of a generation whose session row is already gone', async () => {
    const fixture = await createReleaseFixture();
    const connection = await fixture.connect('generation-without-session');
    for (const entry of await fixture.runtimeRepository.findAllEntries(CLIENT_STATE_SESSIONS_NAMESPACE)) {
        await fixture.runtimeRepository.deleteByKey(CLIENT_STATE_SESSIONS_NAMESPACE, entry.key);
    }

    const disconnected = await fixture.disconnect(connection);

    expect(disconnected.right?.status).toBe('inactive');
    expect(await readHeldConnections(fixture.runtimeRepository, TEST_WS_CONNECTION_HOLDER_ID)).toEqual([]);
});

it('disconnects a socket that has no holder record, as one a previous build accepted, with today\'s result', async () => {
    const fixture = await createReleaseFixture();
    const connection = await fixture.connect('generation-unrecorded');
    for (const entry of await fixture.runtimeRepository.findAllEntries(CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE)) {
        await fixture.runtimeRepository.deleteByKey(CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE, entry.key);
    }

    const disconnected = await fixture.disconnect(connection);

    expect(requireRightSnapshot(disconnected).activeSessions).toEqual([]);
    expect(requireRightWritten(disconnected).event?.eventType).toBe('session-disconnected');
});

it('rolls a disconnect back when its holder record goes between its read and its delete, and the retry completes once', async () => {
    const fixture = await createReleaseFixture();
    const connection = await fixture.connect('generation-release-race');
    fixture.interfereAfterHolderRead(async () => {
        for (const entry of await fixture.runtimeRepository.findAllEntries(CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE)) {
            await fixture.runtimeRepository.deleteByKey(CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE, entry.key);
        }
    });

    const disconnected = await fixture.disconnect(connection);

    expect(fixture.rollbacks()).toBe(1);
    expect(requireRightSnapshot(disconnected).activeSessions).toEqual([]);
    expect(await fixture.readDisconnectEventCount()).toBe(1);
});

it('keeps the holder record when the disconnect\'s client write conflicts, and the retry removes it', async () => {
    const fixture = await createReleaseFixture();
    const connection = await fixture.connect('generation-client-race');
    fixture.interfereAfterMutationRead(async () => {
        for (const entry of await fixture.runtimeRepository.findAllEntries(CLIENT_STATE_SESSIONS_NAMESPACE)) {
            await fixture.runtimeRepository.upsert({
                namespace: CLIENT_STATE_SESSIONS_NAMESPACE,
                key: entry.key,
                value: entry.value,
                expireAtTimestamp: entry.expireAtTimestamp
            });
        }
    });
    // The retry's holder read follows everything the conflicting attempt did after its rollback, and precedes every
    // write of the retry. Armed at the rollback, the read is the retry's, not the conflicting attempt's.
    const heldBeforeRetryWrites: (readonly string[])[] = [];
    fixture.observeAfterRollback(async () => {
        fixture.interfereAfterHolderRead(async () => {
            const held = await readHeldConnections(fixture.runtimeRepository, TEST_WS_CONNECTION_HOLDER_ID);
            heldBeforeRetryWrites.push(held.map((heldConnection) => heldConnection.generationId));
        });
    });

    const disconnected = await fixture.disconnect(connection);

    expect(fixture.rollbacks()).toBe(1);
    expect(heldBeforeRetryWrites).toEqual([['generation-client-race']]);
    expect(requireRightSnapshot(disconnected).activeSessions).toEqual([]);
    expect(await readHeldConnections(fixture.runtimeRepository, TEST_WS_CONNECTION_HOLDER_ID)).toEqual([]);
});

it('assembles and validates no audience group snapshot: the connect read decodes group and member rows only', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new NamespaceRecordingRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    for (const groupId of ['room-one', 'room-two']) {
        await seedAudienceGroup(runtimeRepository, groupId);
    }
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({ database, queue, reader, results, runtimeRepository });
    groupSnapshotValidationCounts.clear();
    const ticketDigest = await putAuthorisedWsTestTicket(authSessions, { session: authSession, generationVersion: 1 });
    runtimeRepository.readNamespaces.clear();

    const connected = await connectAuthorisedWs({ queue, reader, service }, {
        authSession,
        generationId: 'generation-audience',
        ticketDigest,
        input: AUDIENCE_SCOPE
    });

    expect(requireRightSnapshot(connected).activeSessions).toHaveLength(1);
    expect(Object.fromEntries(groupSnapshotValidationCounts)).toEqual({});
    // No presence session, presence summary or publication grant of an audience group is read.
    expect([...runtimeRepository.readNamespaces].filter((namespace) => namespace.startsWith('group-state:')).sort())
        .toEqual([GROUPS_NAMESPACE, MEMBERS_NAMESPACE]);
});

it('asserts the connect read in its computation and in the recompute that validates it, and nowhere else', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({ database, queue, reader, results, runtimeRepository });
    clientMutationReadAssertions.count = 0;

    const connected = await connectAuthorisedWs({ queue, reader, service }, {
        authSession,
        generationId: 'generation-read-assertions',
        ticketDigest: await putAuthorisedWsTestTicket(authSessions, { session: authSession, generationVersion: 1 }),
        input: AUDIENCE_SCOPE
    });

    expect(requireRightSnapshot(connected).activeSessions).toHaveLength(1);
    expect(clientMutationReadAssertions.count).toBe(2);
});

it('ends an authorised websocket session whose login was logged out before its socket closed', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({ database, queue, reader, results, runtimeRepository });
    const connectInput = { authSession, generationId: 'generation-1', input: AUDIENCE_SCOPE } as const;
    await connectAuthorisedWs({ queue, reader, service }, {
        ...connectInput,
        ticketDigest: await putClosingTicket(authSessions, authSession)
    });
    await authSessions.deleteSession(authSession);

    const disconnected = await disconnectAuthorisedWs(
        { queue, reader, results, service },
        toAuthorisedWsClientConnection(connectInput)
    );

    expect(requireRightSnapshot(disconnected).activeSessions).toEqual([]);
    expect(requireRightWritten(disconnected).event?.eventType).toBe('session-disconnected');
    expect(await readHeldConnections(runtimeRepository, TEST_WS_CONNECTION_HOLDER_ID)).toEqual([]);
});

it('serves an authorised websocket disconnect after its own connect behind a backlog of the principal', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({ database, queue, reader, results, runtimeRepository });
    const backlog = ['alice-tab-1', 'alice-tab-2', 'alice-tab-3'].map((sessionId) => issuedSession('alice', sessionId));
    const closing = issuedSession('alice', 'alice-closing-tab');
    for (const session of [...backlog, closing]) {
        await authSessions.putSession(session);
    }
    const backlogConnects = [];
    for (const session of backlog) {
        backlogConnects.push(service.writeAuthorisedWsClientConnect({
            authSession: session,
            generationId: 'generation-1',
            ticketDigest: await putAuthorisedWsTestTicket(authSessions, { session, generationVersion: 1 }),
            holderId: TEST_WS_CONNECTION_HOLDER_ID,
            traceId: CONNECT_TRACE_ID
        }));
    }
    const closingConnect = { authSession: closing, generationId: 'generation-1' } as const;
    const closingConnected = service.writeAuthorisedWsClientConnect({
        ...closingConnect,
        ticketDigest: await putClosingTicket(authSessions, closing),
        holderId: TEST_WS_CONNECTION_HOLDER_ID,
        traceId: CONNECT_TRACE_ID
    });
    await queue.waitForEntryCount(backlog.length + 1);
    const connect = requireQueuedConnect(await queue.readEntries(), closing.sessionId);
    const disconnect = await service.enqueueAuthorisedWsClientDisconnect({
        connection: toAuthorisedWsClientConnection(closingConnect),
        generationVersion: TICKET_GENERATION_VERSION,
        disconnectedAtEpochMs: Date.now(),
        reason: 'socket-closed'
    });

    const completedInPass = new Map<string, number>();
    for (let pass = 1; await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience()) > 0; pass += 1) {
        for (const entry of [connect, disconnect]) {
            if ((await queue.getItem(entry.key))?.status === EntityStatus.COMPLETED && !completedInPass.has(entry.key.resourceId)) {
                completedInPass.set(entry.key.resourceId, pass);
            }
        }
    }

    expect(completedInPass.get(disconnect.key.resourceId)).toBeGreaterThan(completedInPass.get(connect.key.resourceId) ?? Number.POSITIVE_INFINITY);
    expect((await Promise.all([...backlogConnects, closingConnected])).map((result) => result.right?.status)).toEqual([
        'ok',
        'ok',
        'ok',
        'ok'
    ]);
    const snapshot = await createClientStateService({
        runtimeRepository,
        clientStateEventStore: database.clientEventStore,
        serviceId: SERVICE_ID
    }).readSnapshot({ applicationId: DEFAULT_STATE_APPLICATION_ID, workspaceId: DEFAULT_STATE_WORKSPACE_ID, principalId: 'alice' });
    expect(snapshot?.activeSessions.map((session) => session.sessionId).toSorted()).toEqual(['alice-tab-1', 'alice-tab-2', 'alice-tab-3']);
});

it('processes authorised websocket connects in the requested state scope', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('admin', 'admin-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    await new AuthSessionRepository(runtimeRepository).putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({
        database,
        queue,
        reader,
        results,
        runtimeRepository
    });

    const connected = await connectAuthorisedWs({ queue, reader, service }, {
        authSession,
        generationId: 'generation-admin',
        ticketDigest: await putAuthorisedWsTestTicket(new AuthSessionRepository(runtimeRepository), { session: authSession, generationVersion: 1 }),
        input: {
            applicationId: 'ar-eye-hunter',
            workspaceId: 'default',
            expiresAtEpochMs: Date.now() + 60_000,
            userAgent: 'Browser'
        }
    });

    const snapshot = requireRightSnapshot(connected);
    expect(snapshot.principal).toMatchObject({
        applicationId: 'ar-eye-hunter',
        workspaceId: 'default',
        principalId: 'admin',
        username: 'admin'
    });
    expect(snapshot.instances[0]).toMatchObject({
        applicationId: 'ar-eye-hunter',
        workspaceId: 'default',
        clientInstanceId: 'admin',
        userAgent: 'Browser'
    });
    expect(snapshot.activeSessions[0]).toMatchObject({
        applicationId: 'ar-eye-hunter',
        workspaceId: 'default',
        clientInstanceId: 'admin',
        sessionId: 'admin-ws-session',
        transport: 'ws'
    });
});

it('processes authorised websocket connects independently per state scope', async () => {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('admin', 'admin-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    await new AuthSessionRepository(runtimeRepository).putSession(authSession);
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const service = createAuthorisedWsService({
        database,
        queue,
        reader,
        results,
        runtimeRepository
    });

    const authSessions = new AuthSessionRepository(runtimeRepository);
    const defaultConnect = await connectAuthorisedWs({ queue, reader, service }, {
        authSession,
        generationId: 'generation-default',
        ticketDigest: await putAuthorisedWsTestTicket(authSessions, { session: authSession, ticket: 'default-ticket', generationVersion: 1 }),
        input: {
            applicationId: 'rallar-server',
            workspaceId: 'default'
        }
    });
    const scopedConnect = await connectAuthorisedWs({ queue, reader, service }, {
        authSession,
        generationId: 'generation-scoped',
        ticketDigest: await putAuthorisedWsTestTicket(authSessions, { session: authSession, ticket: 'scoped-ticket', generationVersion: 2 }),
        input: {
            applicationId: 'ar-eye-hunter',
            workspaceId: 'default'
        }
    });

    expect(requireRightSnapshot(defaultConnect).principal).toMatchObject({
        applicationId: 'rallar-server',
        workspaceId: 'default'
    });
    expect(requireRightSnapshot(scopedConnect).principal).toMatchObject({
        applicationId: 'ar-eye-hunter',
        workspaceId: 'default'
    });
});

it(
    [
        'disconnects authorised websocket sessions from their connected state scope',
        'while auth exists'
    ].join(' '),
    async () => {
        const queue = new TestResourceInbox();
        const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
        const results = new TestResourceInboxResults();
        const authSession = issuedSession('admin', 'admin-ws-session');
        const runtimeRepository = new FakeRuntimeStateRepository();
        await new AuthSessionRepository(runtimeRepository).putSession(authSession);
        const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
        const service = createAuthorisedWsService({
            database,
            queue,
            reader,
            results,
            runtimeRepository
        });

        const connectInput = {
            authSession,
            generationId: 'generation-scoped',
            input: {
                applicationId: 'ar-eye-hunter',
                workspaceId: 'default',
                expiresAtEpochMs: Date.now() + 60_000
            }
        } as const;
        await connectAuthorisedWs({ queue, reader, service }, {
            ...connectInput,
            ticketDigest: await putClosingTicket(new AuthSessionRepository(runtimeRepository), authSession)
        });
        const disconnected = await drainAuthorisedWsEntry({ queue, reader, results }, () =>
            service.enqueueAuthorisedWsClientDisconnect({
                connection: toAuthorisedWsClientConnection(connectInput),
                generationVersion: TICKET_GENERATION_VERSION,
                disconnectedAtEpochMs: Date.now(),
                reason: 'socket-closed'
            }));

        expect(requireRightSnapshot(disconnected).principal).toMatchObject({
            applicationId: 'ar-eye-hunter',
            workspaceId: 'default',
            principalId: 'admin'
        });
        expect(requireRightSnapshot(disconnected).activeSessions).toHaveLength(0);
        expect(requireRightWritten(disconnected).event).toMatchObject({
            applicationId: 'ar-eye-hunter',
            workspaceId: 'default',
            eventType: 'session-disconnected'
        });
    }
);

interface CreateAuthorisedWsServiceInput {
    readonly database: ReturnType<typeof createAppInboxTestDatabase>;
    readonly queue: TestResourceInbox;
    readonly reader: InboxQueueReader;
    readonly results: TestResourceInboxResults;
    readonly runtimeRepository: FakeRuntimeStateRepository;
    /** Omitted when the test is not about the fence: every holder then reads live. */
    readonly holderLeases?: WsConnectionHolderLeaseReader;
    readonly serviceId?: string;
    /** Omitted for the durable service over the test's repository. */
    readonly clientStateService?: ClientStateService;
}

/** Records the namespace of every selector a batch read names. */
class NamespaceRecordingRuntimeStateRepository extends FakeRuntimeStateRepository {
    readonly readNamespaces = new Set<string>();

    override async readRuntimeStateBatch(
        selectors: readonly RuntimeStateReadBatchSelector[]
    ): Promise<readonly RuntimeStateReadBatchSelection[]> {
        selectors.forEach((selector) => this.readNamespaces.add(selector.namespace));
        return await super.readRuntimeStateBatch(selectors);
    }
}

function createAuthorisedWsService(input: CreateAuthorisedWsServiceInput): AppClientInboxService {
    const serviceId = input.serviceId ?? SERVICE_ID;
    return new AppClientInboxService(
        {
            inboxQueueReader: input.reader,
            resourceInboxRepository: input.queue,
            resourceInboxResultsRepository: input.results,
            database: input.database,
            clientStateService: input.clientStateService ?? createClientStateService({
                runtimeRepository: input.runtimeRepository,
                clientStateEventStore: input.database.clientEventStore,
                serviceId
            }),
            holderLeases: input.holderLeases ?? LIVE_WS_CONNECTION_HOLDER_LEASES
        },
        {
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            serviceId,
            wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
            disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
        }
    );
}

interface ReleaseFixture {
    readonly runtimeRepository: FakeRuntimeStateRepository;
    connect(generationId: string): Promise<ClientAuthorisedWsSessionConnectAppInboxPayload>;
    disconnect(
        connection: ClientAuthorisedWsSessionConnectAppInboxPayload
    ): Promise<Either<AppInboxFailure, AuthorisedWsClientMutationResult>>;
    /** Runs once, after the next disconnect has read its holder record and before it writes. */
    interfereAfterHolderRead(interference: () => Promise<void>): void;
    /** Runs once, after the next disconnect has read its client rows and before it writes. */
    interfereAfterMutationRead(interference: () => Promise<void>): void;
    /**
     * Runs once, after the next transaction has rolled back, before the failed attempt's own code after its rollback and
     * before the queue can redeliver its entry. The retry of a conflict may run in the same dequeue pass, so a read after
     * that pass can see the retry's writes.
     */
    observeAfterRollback(observation: () => Promise<void>): void;
    rollbacks(): number;
    readDisconnectEventCount(): Promise<number>;
}

/** One connected session whose disconnect can be interleaved with a write, as a concurrent writer would. */
async function createReleaseFixture(): Promise<ReleaseFixture> {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const authSession = issuedSession('alice', 'alice-ws-session');
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    await authSessions.putSession(authSession);
    const rollback = createRollbackObservation();
    const database = createAppInboxTestDatabase(queue, results, {
        runtimeRepository,
        onTransactionRollback: rollback.onTransactionRollback
    });
    const durable = createClientStateService({
        runtimeRepository,
        clientStateEventStore: database.clientEventStore,
        serviceId: SERVICE_ID
    });
    const interfering = createInterferingClientStateService(durable);
    const service = createAuthorisedWsService({
        database,
        queue,
        reader,
        results,
        runtimeRepository,
        clientStateService: interfering.clientStateService
    });
    return {
        runtimeRepository,
        connect: async (generationId) => {
            const input = { authSession, generationId, input: AUDIENCE_SCOPE } as const;
            const connected = await connectAuthorisedWs({ queue, reader, service }, {
                ...input,
                ticketDigest: await putClosingTicket(authSessions, authSession)
            });
            expect(connected.right?.status).toBe('ok');
            return toAuthorisedWsClientConnection(input);
        },
        disconnect: async (connection) => await disconnectAuthorisedWs({ queue, reader, results, service }, connection),
        interfereAfterHolderRead: interfering.interfereAfterHolderRead,
        interfereAfterMutationRead: interfering.interfereAfterMutationRead,
        observeAfterRollback: rollback.observeAfterRollback,
        rollbacks: rollback.rollbacks,
        readDisconnectEventCount: async () =>
            (await durable.listEvents({ ...AUDIENCE_SCOPE, principalId: authSession.clientId }))
                .filter((event) => event.eventType === 'session-disconnected').length
    };
}

interface RollbackObservation {
    /** The test database's rollback hook: it runs after the runtime rows are restored, before the error propagates. */
    readonly onTransactionRollback: () => Promise<void>;
    observeAfterRollback(observation: () => Promise<void>): void;
    rollbacks(): number;
}

function createRollbackObservation(): RollbackObservation {
    let rollbacks = 0;
    let afterRollback: (() => Promise<void>) | undefined;
    return {
        onTransactionRollback: async () => {
            rollbacks += 1;
            const observation = afterRollback;
            afterRollback = undefined;
            await observation?.();
        },
        observeAfterRollback: (observation) => {
            afterRollback = observation;
        },
        rollbacks: () => rollbacks
    };
}

interface InterferingClientStateService {
    readonly clientStateService: ClientStateService;
    interfereAfterHolderRead(interference: () => Promise<void>): void;
    interfereAfterMutationRead(interference: () => Promise<void>): void;
}

/** The durable service, whose next holder read or client read is followed by an interference before it returns. */
function createInterferingClientStateService(durable: ClientStateService): InterferingClientStateService {
    let afterHolderRead: (() => Promise<void>) | undefined;
    let afterMutationRead: (() => Promise<void>) | undefined;
    const clientStateService: ClientStateService = {
        ...durable,
        connectionHolders: {
            ...durable.connectionHolders,
            readGenerationRecord: async (ref) => {
                const read = await durable.connectionHolders.readGenerationRecord(ref);
                const interference = afterHolderRead;
                afterHolderRead = undefined;
                await interference?.();
                return read;
            }
        },
        read: async (command) => {
            const read = await durable.read(command);
            const interference = afterMutationRead;
            afterMutationRead = undefined;
            await interference?.();
            return read;
        }
    };
    return {
        clientStateService,
        interfereAfterHolderRead: (interference) => {
            afterHolderRead = interference;
        },
        interfereAfterMutationRead: (interference) => {
            afterMutationRead = interference;
        }
    };
}

async function readHeldConnections(
    runtimeRepository: FakeRuntimeStateRepository,
    holderId: string
): Promise<readonly ClientAuthorisedWsSessionConnectAppInboxPayload[]> {
    const page = await createWsConnectionHolderRecordReader({ repository: runtimeRepository, nowMs: Date.now })
        .readHolderPage({ holderId, afterKey: null, limit: 100 });
    return page.records.map((entry) => entry.record.connection);
}

function requireRightSnapshot(
    result: Either<AppInboxFailure, AuthorisedWsClientMutationResult>
): ClientSnapshot {
    return requireRightWritten(result).snapshot;
}

function requireRightWritten(
    result: Either<AppInboxFailure, AuthorisedWsClientMutationResult>
): ClientMutationWritten {
    if (!result.right) {
        throw new Error(result.left?.message ?? 'Expected client app-inbox right result');
    }
    if (result.right.status !== 'ok') {
        throw new Error(`Expected client mutation result, received ${result.right.status}`);
    }
    return requireClientMutationWritten(result.right);
}

function requireClientMutationWritten(written: ClientStateWritten): ClientMutationWritten {
    return written.result;
}

function issuedSession(clientId: string, sessionId: string): IssuedAuthSession {
    const nowEpochMs = Date.now();
    return {
        clientId,
        accessToken: `${clientId}-token`,
        username: clientId,
        sessionId,
        issuedAtEpochMs: nowEpochMs - 1_000,
        expiresAtEpochMs: nowEpochMs + 60_000
    };
}

interface AuthorisedWsTestQueue {
    readonly queue: TestResourceInbox;
    readonly reader: InboxQueueReader;
    readonly results: TestResourceInboxResults;
}

async function drainAuthorisedWsEntry(
    { queue, reader, results }: AuthorisedWsTestQueue,
    enqueue: () => Promise<ResourceEntry>
): Promise<Either<AppInboxFailure, AuthorisedWsClientMutationResult>> {
    const entry = await enqueue();
    await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience());
    return await readCompletedAppInboxResult({
        statusRepository: queue,
        resultRepository: results,
        entry,
        decodeResult: decodeAuthorisedWsClientMutationResult
    });
}

/** The ticket of a connection the test closes. */
async function putClosingTicket(authSessions: AuthSessionRepository, session: IssuedAuthSession): Promise<string> {
    return await putAuthorisedWsTestTicket(authSessions, {
        session,
        ticket: `${session.sessionId}-closing-ticket`,
        generationVersion: TICKET_GENERATION_VERSION
    });
}

interface AuthorisedWsConnectQueue {
    readonly queue: TestResourceInbox;
    readonly reader: InboxQueueReader;
    readonly service: AppClientInboxService;
}

/** Drains the queue while the connect waits for its result, as the upgrade route does. */
async function connectAuthorisedWs(
    { queue, reader, service }: AuthorisedWsConnectQueue,
    input: ToAuthorisedWsClientConnectionInput & Readonly<{ ticketDigest: string; }>
): Promise<Either<AppInboxFailure, AuthorisedWsClientMutationResult>> {
    const queuedBefore = (await queue.readEntries()).length;
    const connected = service.writeAuthorisedWsClientConnect({ ...input, holderId: TEST_WS_CONNECTION_HOLDER_ID, traceId: CONNECT_TRACE_ID });
    await queue.waitForEntryCount(queuedBefore + 1);
    const [result] = await drainUntilSettled(reader, [connected]);
    return result!;
}

interface AuthorisedWsDisconnectQueue extends AuthorisedWsTestQueue {
    readonly service: AppClientInboxService;
}

/** Drains the queue, retries included, until the disconnect of the connection has its durable result. */
async function disconnectAuthorisedWs(
    { queue, reader, results, service }: AuthorisedWsDisconnectQueue,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): Promise<Either<AppInboxFailure, AuthorisedWsClientMutationResult>> {
    const entry = await service.enqueueAuthorisedWsClientDisconnect({
        connection,
        generationVersion: TICKET_GENERATION_VERSION,
        disconnectedAtEpochMs: Date.now(),
        reason: 'socket-closed'
    });
    const [result] = await drainUntilSettled(reader, [
        readCompletedAppInboxResult({
            statusRepository: queue,
            resultRepository: results,
            entry,
            decodeResult: decodeAuthorisedWsClientMutationResult
        })
    ]);
    return result!;
}

/** One pass at a time, retries included, until every waiting command has its result. */
async function drainUntilSettled<T>(reader: InboxQueueReader, pending: readonly Promise<T>[]): Promise<T[]> {
    let settled = false;
    const all = Promise.all(pending).finally(() => {
        settled = true;
    });
    while (!settled) {
        await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience());
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return await all;
}

function requireQueuedConnect(entries: readonly ResourceEntry[], sessionId: string): ResourceEntry {
    const entry = entries.find((candidate) => candidate.resource.includes('CLIENT_AUTHORISED_WS_CONNECT') && candidate.resource.includes(sessionId));
    if (entry === undefined) {
        throw new Error(`Expected a queued connect for ${sessionId}`);
    }
    return entry;
}

async function seedAudienceGroup(runtimeRepository: FakeRuntimeStateRepository, groupId: string): Promise<void> {
    const groups = createTestGroupStateRepository(runtimeRepository);
    await groups.putGroup(createTestGroup({ ...AUDIENCE_SCOPE, groupId, ownerPrincipalId: 'alice', activeMemberCount: 2 }));
    for (const principalId of ['alice', 'bob']) {
        await groups.putMember(activeMember(groupId, principalId));
    }
}

function activeMember(groupId: string, principalId: string): GroupMember {
    const audit: AuditStamp = {
        atEpochMs: 1,
        actor: { kind: 'service', serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
    return {
        ...AUDIENCE_SCOPE,
        groupId,
        principalId,
        role: principalId === 'alice' ? 'owner' : 'member',
        status: 'active',
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        joined: audit,
        left: null,
        removed: null,
        banned: null,
        updated: audit
    };
}
