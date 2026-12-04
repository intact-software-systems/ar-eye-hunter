import { createDefaultAppInboxQueueMessage } from '@shared-server/rallar-system/app-inbox/app-inbox-queue-entry.ts';
import { AppInboxQueueEntryWriter } from '@shared-server/rallar-system/app-inbox/client/app-inbox-queue-entry-writer.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import {
    GROUP_MOVE_PARTICIPANT_CLAIMS_NAMESPACE,
    groupMovePrincipalKey
} from '@shared-server/rallar-system/group-state/move/group-move-claims.ts';
import { decodeGroupMoveDeadline, type GroupMoveDeadline } from '@shared-server/rallar-system/group-state/move/group-move-deadline.ts';
import { toGroupMutationAttemptFacts } from '@shared-server/rallar-system/group-state/mutation/to-group-mutation-attempt-facts.ts';
import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { SESSIONS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { toGroupSessionCleanupEnqueue } from '@shared-server/rallar-system/group-state/presence/group-presence-service.ts';
import { readGroupSessionCleanupCandidates } from '@shared-server/rallar-system/group-state/presence/group-session-cleanup.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { GroupPresenceSession, GroupScope } from '@shared/api/group-types.ts';
import type { ConnectGroupPresenceSessionRequest } from '@shared/api/state-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { describe, expect, it } from 'vitest';

import { ReadBatchFakeRuntimeStateRepository } from '../../../runtime-state/test-support/read-batch-fake-runtime-state-repository.ts';
import { TestResourceInbox } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import { createTestAuthSession, createTestGroupStateRuntime } from '../group-state-test-runtime.ts';
import { groupRef } from '../mutation/group-mutation-test-runtime.ts';
import { GRANT_ROOM, seedGrantRoom } from '../mutation/group-publication-grant-test-runtime.ts';
import { SUBSCRIPTION_NOW_EPOCH_MS, writeClientSessionRow } from '../mutation/group-topic-subscription-test-runtime.ts';
import { createMaintenance, createService, seedOpenGroup } from './group-presence-test-runtime.ts';

const SCOPE: GroupScope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const AUTH_SESSION = {
    clientId: 'alice',
    username: 'alice',
    sessionId: 'session:alice=1',
    issuedAtEpochMs: 1_000,
    expiresAtEpochMs: 1_000_000
} as const;
const DISCONNECTED_AT_EPOCH_MS = 5_000;
const CONNECTION_GENERATION_ID = 'ws-generation-1';
const CLOSED_CONNECTION: ClientAuthorisedWsSessionConnectAppInboxPayload = {
    authSession: AUTH_SESSION,
    generationId: CONNECTION_GENERATION_ID,
    generationStartedAtEpochMs: 2_000,
    scope: SCOPE,
    principalId: AUTH_SESSION.clientId,
    clientInstanceId: 'alice-browser',
    displayName: 'Alice',
    userAgent: null,
    platform: 'web',
    capabilities: [],
    expiresAtEpochMs: AUTH_SESSION.expiresAtEpochMs
};

interface CleanupEnqueuer {
    readonly serviceId: string;
    readonly writer: AppInboxQueueEntryWriter;
}

describe('group session cleanup candidates', () => {
    it('reads the disconnecting session\'s presence rows by their key suffix, never the whole namespace', async () => {
        const { runtime, groups } = createRuntime();
        await groups.putPresenceSession(session({ groupId: 'room-one' }));
        await groups.putPresenceSession(session({ groupId: 'room-two' }));
        // Ids that share the session id's tail or extend it, around its encoded ':' and '='.
        await groups.putPresenceSession(session({ groupId: 'room-two', sessionId: 'xsession:alice=1' }));
        await groups.putPresenceSession(session({ groupId: 'room-two', sessionId: 'session:alice=12' }));
        await groups.putPresenceSession(session({ groupId: 'unrelated', sessionId: 'session-bob', principalId: 'bob' }));
        runtime.readBatchCalls.length = 0;

        const candidates = await readCandidates(groups);

        expect(candidates.map((candidate) => `${candidate.groupId}/${candidate.sessionId}`)).toEqual([
            'room-one/session:alice=1',
            'room-two/session:alice=1'
        ]);
        expect(runtime.wholeNamespaceReads).not.toContain(SESSIONS_NAMESPACE);
        expect(runtime.readBatchCalls.flat().map((selector) => [selector.namespace, selector.kind])).toEqual([
            [SESSIONS_NAMESPACE, 'suffix']
        ]);
    });

    it('keeps only the principal\'s live rows of the closing socket in the disconnect scope that predate the disconnect', async () => {
        const { groups } = createRuntime();
        await groups.putPresenceSession(session({ groupId: 'kept' }));
        await groups.putPresenceSession(session({ groupId: 'other-workspace', workspaceId: 'workspace-2' }));
        await groups.putPresenceSession(session({ groupId: 'other-principal', principalId: 'mallory' }));
        await groups.putPresenceSession(session({ groupId: 'already-disconnected', disconnectedAtEpochMs: 4_000 }));
        await groups.putPresenceSession(session({ groupId: 'reconnected-later', connectedAtEpochMs: 6_000 }));
        await groups.putPresenceSession(session({ groupId: 'heartbeat-later', lastHeartbeatAtEpochMs: 6_000 }));
        await groups.putPresenceSession(session({ groupId: 'other-session', sessionId: 'session:alice=2' }));
        // The same auth session's reconnected socket took this row over before the old socket's close arrived.
        await groups.putPresenceSession(
            session({ groupId: 'reconnected-socket', connectionGenerationId: 'ws-generation-2' })
        );

        const candidates = await readCandidates(groups);

        expect(candidates.map((candidate) => candidate.groupId)).toEqual(['kept']);
    });
});

describe('the group session cleanup command', () => {
    it('keys a clean close and a server-lost close of one generation apart, each by its session, generation and reason', () => {
        const close = { connection: CLOSED_CONNECTION, disconnectedAtEpochMs: DISCONNECTED_AT_EPOCH_MS };

        expect(toGroupSessionCleanupEnqueue({ ...close, reason: 'socket-closed' }, 'server-a').resourceId)
            .toBe('group-presence-session-cleanup:session%3Aalice%3D1:ws-generation-1:socket-closed');
        expect(toGroupSessionCleanupEnqueue({ ...close, reason: 'server-lost' }, 'server-a').resourceId)
            .toBe('group-presence-session-cleanup:session%3Aalice%3D1:ws-generation-1:server-lost');
    });

    it('stores one server-lost cleanup of a generation however many servers enqueue it', async () => {
        const queue = new TestResourceInbox();
        const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
        const close = { connection: CLOSED_CONNECTION, disconnectedAtEpochMs: DISCONNECTED_AT_EPOCH_MS, reason: 'server-lost' };
        const [first, second] = ['server-a', 'server-b'].map((serviceId) => ({
            serviceId,
            writer: new AppInboxQueueEntryWriter({
                inboxQueueReader: reader,
                newResourceId: () => crypto.randomUUID(),
                createMessage: createDefaultAppInboxQueueMessage
            }, { serviceId, defaultTopicId: 'app-inbox.group-state' })
        })) as [CleanupEnqueuer, CleanupEnqueuer];

        const stored = await first.writer.enqueue({ ...toGroupSessionCleanupEnqueue(close, first.serviceId), traceId: 'trace-a' });
        const again = await second.writer.enqueue({ ...toGroupSessionCleanupEnqueue(close, second.serviceId), traceId: 'trace-b' });

        expect(again).toEqual(stored);
        expect(await queue.readEntries()).toEqual([stored]);
    });
});

describe('generation change, same session', () => {
    it('a connect under the reopened socket\'s generation and a fresh presence generation reopens the closed row', async () => {
        const runtime = new GroupBarrierRepository();
        await seedGrantRoom(runtime);
        await writeClientSessionRow({ runtime, principalId: 'bob', generationId: 'bob-ws-generation-1', overrides: {} });
        await connectBob(runtime, SUBSCRIPTION_NOW_EPOCH_MS, {
            generationId: 'bob-presence-generation-1',
            connectionGenerationId: 'bob-ws-generation-1'
        });
        const closedAt = SUBSCRIPTION_NOW_EPOCH_MS + 1_000;
        expect(await readBobCleanupCandidates(runtime, 'bob-ws-generation-1', closedAt)).toHaveLength(1);
        await createMaintenance(runtime, closedAt).disconnectPresenceSessionsBySessionIdWritten('bob-session', closedAt);
        await writeClientSessionRow({ runtime, principalId: 'bob', generationId: 'bob-ws-generation-2', overrides: {} });

        // The joined presence generation is spent: reusing it on the closed row is a no-op.
        await connectBob(runtime, closedAt + 500, {
            generationId: 'bob-presence-generation-1',
            connectionGenerationId: 'bob-ws-generation-2'
        });
        expect(await readBobPresence(runtime)).toMatchObject({ status: 'disconnected' });
        await connectBob(runtime, closedAt + 1_000, {
            generationId: 'bob-presence-generation-2',
            connectionGenerationId: 'bob-ws-generation-2'
        });

        expect(await readBobPresence(runtime)).toMatchObject({
            generationId: 'bob-presence-generation-2',
            connectionGenerationId: 'bob-ws-generation-2',
            status: 'active',
            disconnectedAtEpochMs: null
        });
        expect(await readBobCleanupCandidates(runtime, 'bob-ws-generation-1', closedAt + 2_000)).toEqual([]);
        await expect(connectBob(runtime, closedAt + 1_500, {
            generationId: 'bob-presence-generation-3',
            connectionGenerationId: 'bob-ws-generation-1'
        })).rejects.toMatchObject({ denial: { code: 'stale-generation' } });
    });
});

describe('a socket close that ends a pinned move participant', () => {
    it('signals the departure only for the room the move proposes to leave, across every room the close ends', async () => {
        const runtime = new GroupBarrierRepository();
        await seedGrantRoom(runtime);
        await seedOpenGroup(runtime, 'other-room');
        const service = createService({
            runtimeRepository: runtime,
            nowEpochMs: SUBSCRIPTION_NOW_EPOCH_MS,
            attemptCount: 1,
            injectedRandomId: undefined,
            timing: undefined
        });
        await service.joinGroup(SCOPE, 'other-room', { actorPrincipalId: 'bob', requestId: 'join-bob-other-room' });
        for (const groupId of [GRANT_ROOM, 'other-room']) {
            await connectBobTo(runtime, groupId);
        }
        await runtime.upsert({
            namespace: GROUP_MOVE_PARTICIPANT_CLAIMS_NAMESPACE,
            key: groupMovePrincipalKey(SCOPE, 'bob'),
            value: JSON.stringify({ source: groupRef(GRANT_ROOM), moveId: 'move-1', principalId: 'bob' }),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });

        const closedAt = SUBSCRIPTION_NOW_EPOCH_MS + 1_000;
        const outbox = await computeBobSocketClose(runtime, closedAt);

        expect(outbox.rooms.sort()).toEqual([GRANT_ROOM, 'other-room']);
        expect(outbox.departures).toEqual([{
            kind: 'participant-departure',
            source: groupRef(GRANT_ROOM),
            moveId: 'move-1',
            sessionId: 'bob-session',
            generationId: 'bob-presence-generation-1',
            generationVersion: SUBSCRIPTION_NOW_EPOCH_MS,
            departedAtEpochMs: closedAt
        }]);
    });
});

interface SocketCloseOutbox {
    readonly rooms: string[];
    readonly departures: readonly GroupMoveDeadline[];
}

/** The per-room read and compute of one socket close, as the session cleanup command runs them before its write. */
async function computeBobSocketClose(runtime: GroupBarrierRepository, closedAt: number): Promise<SocketCloseOutbox> {
    const durable = createTestGroupStateRuntime({ runtimeRepository: runtime, now: () => closedAt, serviceId: 'group-service' }).durable;
    const ingresses = await durable.captureSessionCleanupMutationIngresses({
        scope: SCOPE,
        authSession: createTestAuthSession('bob'),
        principalId: 'bob',
        connectionGenerationId: 'bob-ws-generation-1',
        disconnectedAtEpochMs: closedAt,
        reason: 'socket-closed'
    });
    const rooms: string[] = [];
    const departures: GroupMoveDeadline[] = [];
    for (const ingress of ingresses) {
        const command = {
            ...ingress,
            facts: toGroupMutationAttemptFacts({ ingressFacts: ingress.facts, attemptCount: 1, laneNowEpochMs: closedAt, traceId: 'close' })
        };
        const computed = durable.compute(command, await durable.read(command));
        rooms.push(command.command.aggregateRef.groupId);
        const messages = computed.outcome === 'write' ? computed.outboxWrites.map((write) => decodePersistedALMessageRow(write.entry)) : [];
        departures.push(
            ...messages.filter((message) => message.payload.typeId === 'GROUP_MOVE_DEADLINE').map((message) =>
                decodeGroupMoveDeadline(JSON.parse(message.payload.resource))
            )
        );
    }
    return { rooms, departures };
}

async function connectBobTo(runtime: GroupBarrierRepository, groupId: string): Promise<void> {
    await createService({ runtimeRepository: runtime, nowEpochMs: SUBSCRIPTION_NOW_EPOCH_MS, attemptCount: 1, injectedRandomId: undefined, timing: undefined })
        .connectPresenceSession(
            SCOPE,
            groupId,
            'bob-session',
            {
                principalId: 'bob',
                generationId: 'bob-presence-generation-1',
                connectionGenerationId: 'bob-ws-generation-1',
                publicationKey: null,
                actorPrincipalId: 'bob',
                requestId: `connect-bob-${groupId}`
            }
        );
}

interface SessionInput {
    readonly groupId: string;
    readonly sessionId?: string;
    readonly principalId?: string;
    readonly workspaceId?: string;
    readonly connectedAtEpochMs?: number;
    readonly lastHeartbeatAtEpochMs?: number;
    readonly disconnectedAtEpochMs?: number;
    readonly connectionGenerationId?: string;
}

function createRuntime() {
    const runtime = new ReadBatchFakeRuntimeStateRepository();
    return { runtime, groups: createTestGroupStateRepository(runtime) };
}

async function readCandidates(groups: GroupStateRepository): Promise<readonly GroupPresenceSession[]> {
    return await readGroupSessionCleanupCandidates(groups, {
        scope: SCOPE,
        authSession: AUTH_SESSION,
        principalId: AUTH_SESSION.clientId,
        connectionGenerationId: CONNECTION_GENERATION_ID,
        disconnectedAtEpochMs: DISCONNECTED_AT_EPOCH_MS,
        reason: 'socket-closed'
    });
}

function session(input: SessionInput): GroupPresenceSession {
    const connectedAtEpochMs = input.connectedAtEpochMs ?? 2_000;
    const common = {
        applicationId: SCOPE.applicationId,
        workspaceId: input.workspaceId ?? SCOPE.workspaceId,
        groupId: input.groupId,
        sessionId: input.sessionId ?? AUTH_SESSION.sessionId,
        principalId: input.principalId ?? AUTH_SESSION.clientId,
        generationId: 'generation-1',
        connectionGenerationId: input.connectionGenerationId ?? CONNECTION_GENERATION_ID,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: connectedAtEpochMs,
        connectedAtEpochMs,
        lastHeartbeatAtEpochMs: input.lastHeartbeatAtEpochMs ?? Math.max(connectedAtEpochMs, 3_000),
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER
    };
    return input.disconnectedAtEpochMs === undefined
        ? { ...common, status: 'active', disconnectedAtEpochMs: null, disconnectReason: null }
        : {
            ...common,
            status: 'disconnected',
            disconnectedAtEpochMs: input.disconnectedAtEpochMs,
            disconnectReason: 'closed'
        };
}

async function connectBob(
    runtime: GroupBarrierRepository,
    nowEpochMs: number,
    generations: Pick<ConnectGroupPresenceSessionRequest, 'generationId' | 'connectionGenerationId'>
): Promise<void> {
    await createService({ runtimeRepository: runtime, nowEpochMs, attemptCount: 1, injectedRandomId: undefined, timing: undefined }).connectPresenceSession(
        SCOPE,
        GRANT_ROOM,
        'bob-session',
        {
            principalId: 'bob',
            ...generations,
            publicationKey: null,
            actorPrincipalId: 'bob',
            requestId: `connect-bob-${generations.generationId}-${generations.connectionGenerationId}`
        }
    );
}

async function readBobPresence(runtime: GroupBarrierRepository): Promise<GroupPresenceSession | undefined> {
    return await createTestGroupStateRepository(runtime).findPresenceSession({
        ...groupRef(GRANT_ROOM),
        sessionId: 'bob-session'
    });
}

async function readBobCleanupCandidates(
    runtime: GroupBarrierRepository,
    connectionGenerationId: string,
    disconnectedAtEpochMs: number
): Promise<readonly GroupPresenceSession[]> {
    return await readGroupSessionCleanupCandidates(createTestGroupStateRepository(runtime), {
        scope: SCOPE,
        authSession: createTestAuthSession('bob'),
        principalId: 'bob',
        connectionGenerationId,
        disconnectedAtEpochMs,
        reason: 'socket-closed'
    });
}
