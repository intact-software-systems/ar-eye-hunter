import { describe, expect, it } from 'vitest';

import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { createCachedGroupStateService } from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import { GroupStateSnapshotReadThroughCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-snapshot-read-through-cache.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import { createTestPrincipalGroupList } from '@shared-test/shared-server/create-test-principal-group-list.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { configureSharedStateRepositories } from '@shared/repository/configure-shared-state-repositories.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createGroupStateServiceFixture } from '../../state-sync/create-group-state-service-fixture.ts';
import { createGroupSnapshot } from './group-state-snapshot-test-fixtures.ts';

const LEASE_MS = 120_000;
const HEARTBEAT_MS = 20_000;

/**
 * A room WS send picks its receivers from the room list its process holds in memory. A heartbeat writes the lease to
 * the database only, so the list has to take the newer leases from the current reads the process makes anyway.
 */
describe('the room list of a room in which nothing but heartbeats happens', () => {
    it('still names every session after the leases it was filled with have ended', async () => {
        const room = createQuietRoom(['alice', 'bob']);

        for (let elapsedMs = 0; elapsedMs < 3 * LEASE_MS; elapsedMs += HEARTBEAT_MS) {
            room.passTime(HEARTBEAT_MS);
            room.renewLeases(['alice', 'bob']);
            await room.service.readCurrentSnapshot(room.ref);
        }

        expect(room.resolveReceivers()).toEqual(['alice', 'bob']);
    });

    it('takes the newer leases from the read that judges a room row at its dequeue', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(LEASE_MS - 1);
        room.renewLeases(['alice', 'bob']);
        room.passTime(HEARTBEAT_MS);

        await room.service.readCurrentPublicationAuthority(room.ref, 'room.chat');

        expect(room.resolveReceivers()).toEqual(['alice', 'bob']);
    });

    it('keeps naming the others when one session stops its heartbeats', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(LEASE_MS / 2);
        room.renewLeases(['alice']);
        await room.service.readCurrentSnapshot(room.ref);
        room.passTime(LEASE_MS / 2 + 1);
        room.renewLeases(['alice']);

        await room.service.readCurrentSnapshot(room.ref);

        expect(room.resolveReceivers()).toEqual(['alice']);
    });

    it('keeps naming the others when one session\'s lease ends and no other lease has moved since', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(LEASE_MS / 2);
        room.renewLeases(['alice']);
        await room.service.readCurrentSnapshot(room.ref);
        room.passTime(LEASE_MS / 2 + 1);

        await room.service.readCurrentSnapshot(room.ref);

        expect(room.resolveReceivers()).toEqual(['alice']);
    });

    it('names a session again when its heartbeats resume at the same revision', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(LEASE_MS + 1);
        room.renewLeases(['alice']);
        await room.service.readCurrentSnapshot(room.ref);
        expect(room.resolveReceivers()).toEqual(['alice']);
        room.passTime(HEARTBEAT_MS);
        room.renewLeases(['alice', 'bob']);

        await room.service.readCurrentSnapshot(room.ref);

        expect(room.resolveReceivers()).toEqual(['alice', 'bob']);
    });

    it.each([
        { lapsed: 'every session', renewedBeforeRead: [], resumed: ['alice', 'bob'] },
        { lapsed: 'one session', renewedBeforeRead: ['alice'], resumed: ['bob'] }
    ])('names $lapsed again after a read showed it gone, when only it resumes', async ({ renewedBeforeRead, resumed }) => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(LEASE_MS / 2);
        room.renewLeases(renewedBeforeRead);
        await room.service.readCurrentSnapshot(room.ref);
        room.passTime(LEASE_MS / 2 + 1);
        await room.service.readCurrentSnapshot(room.ref);
        expect(room.resolveReceivers()).toEqual(renewedBeforeRead);
        room.renewLeases(resumed);

        await room.service.readCurrentSnapshot(room.ref);

        expect(room.resolveReceivers()).toEqual(['alice', 'bob']);
    });

    it('names a session that resumed while the only one it still named lapsed', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(LEASE_MS / 2);
        room.renewLeases(['alice']);
        room.passTime(LEASE_MS / 2 + 1);
        await room.service.readCurrentSnapshot(room.ref);
        expect(room.resolveReceivers()).toEqual(['alice']);
        room.passTime(LEASE_MS / 2);
        room.renewLeases(['bob']);

        await room.service.readCurrentSnapshot(room.ref);

        expect(room.resolveReceivers()).toEqual(['bob']);
    });

    it('takes a newer room state that this process was never told of', async () => {
        const room = createQuietRoom(['alice']);
        room.setCurrent(createLeasedRoom(2, ['alice', 'bob'], room.now()));

        await room.service.readCurrentSnapshot(room.ref);

        expect(room.resolveReceivers()).toEqual(['alice', 'bob']);
    });
});

describe('a current read that finished late', () => {
    it('does not bring back a session the list has dropped at a newer revision', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(HEARTBEAT_MS);
        room.renewLeases(['alice', 'bob']);
        const late = room.holdNextCurrentRead();
        const reading = room.service.readCurrentSnapshot(room.ref);
        room.cache.observe(createRoomWithout(room.current(), 'bob'));

        late.release();
        await reading;

        expect(room.resolveReceivers()).toEqual(['alice']);
    });

    it('does not bring back a session that a later read at the same revision no longer showed', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(HEARTBEAT_MS);
        room.renewLeases(['alice', 'bob']);
        const late = room.holdNextCurrentRead();
        const reading = room.service.readCurrentSnapshot(room.ref);
        room.passTime(1);
        room.setCurrent(renewSessions({ ...room.current(), activeSessions: [room.current().activeSessions[0]!], onlineMemberCount: 1 }, ['alice'], room.now()));
        await room.service.readCurrentSnapshot(room.ref);

        late.release();
        await reading;

        expect(room.resolveReceivers()).toEqual(['alice']);
    });

    it('does not bring back a session whose resumed lease it saw, once a later read no longer showed it', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(LEASE_MS / 2);
        room.renewLeases(['alice']);
        await room.service.readCurrentSnapshot(room.ref);
        room.passTime(LEASE_MS / 2 + 1);
        room.renewLeases(['bob']);
        const late = room.holdNextCurrentRead();
        const reading = room.service.readCurrentSnapshot(room.ref);
        room.setCurrent({ ...room.current(), activeSessions: [room.current().activeSessions[0]!], onlineMemberCount: 1 });
        await room.service.readCurrentSnapshot(room.ref);

        late.release();
        await reading;

        expect(room.resolveReceivers()).toEqual(['alice']);
    });

    it('does not name the connection a session has left for a newer one', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(HEARTBEAT_MS);
        room.renewLeases(['alice', 'bob']);
        const late = room.holdNextCurrentRead();
        const reading = room.service.readCurrentSnapshot(room.ref);
        const moved = createMovedRoom(room.current(), 'bob', 'newer-connection');
        room.cache.observe(moved);

        late.release();
        await reading;

        expect(room.cache.findByRef(room.ref)).toBe(moved);
    });
});

describe('a session whose lease has really ended', () => {
    it('is not named once every lease of the room has ended', async () => {
        const room = createQuietRoom(['alice', 'bob']);
        room.passTime(LEASE_MS + 1);

        await room.service.readCurrentSnapshot(room.ref);

        expect(room.resolveReceivers()).toEqual([]);
    });
});

interface QuietRoom {
    readonly ref: GroupSnapshot['group'];
    readonly cache: GroupStateSnapshotReadThroughCache;
    readonly service: ReturnType<typeof createCachedGroupStateService>;
    now(): number;
    passTime(durationMs: number): void;
    /** The room as the database holds it; a read shows only the sessions whose lease is running. */
    current(): GroupSnapshot;
    setCurrent(snapshot: GroupSnapshot): void;
    renewLeases(sessionIds: readonly string[]): void;
    /** The next current read keeps what it read and answers with it only once released. */
    holdNextCurrentRead(): { readonly release: () => void; };
    /** The sessions a room send reaches, each with its socket open on this process. */
    resolveReceivers(): readonly string[];
}

function createQuietRoom(sessionIds: readonly string[]): QuietRoom {
    let nowEpochMs = Date.now();
    let current = createLeasedRoom(1, sessionIds, nowEpochMs);
    let held: Promise<void> | undefined;
    const manager = new RepositoryManager();
    configureSharedStateRepositories({ clientSnapshots: { ttlMs: LEASE_MS }, groupSnapshots: { ttlMs: LEASE_MS } }, manager);
    const repository: GroupStateRepository = createTestGroupStateRepository(new FakeRuntimeStateRepository());
    const cache = new GroupStateSnapshotReadThroughCache({ groupsRepository: repository, manager, now: () => nowEpochMs });
    cache.observe(current);
    const sockets = createOpenSockets(['alice', 'bob']);
    const resolver = createWsServerTargetResolver(sockets, {
        grantedTopics: new WsGrantedTopicSet(),
        findGroupSnapshotByRef: (ref) => cache.findByRef(ref),
        now: () => nowEpochMs
    });
    const service = createCachedGroupStateService({
        durable: {
            ...createGroupStateServiceFixture(),
            readGroupTopicSubscriptionAuthority: async () => ({ subscriptions: [], liveSessionGenerations: {} })
        },
        cache,
        current: {
            readSnapshot: async () => {
                const read = toLiveRoom(current, nowEpochMs);
                const wait = held;
                held = undefined;
                await wait;
                return read;
            }
        },
        principalGroups: createTestPrincipalGroupList(repository)
    });
    return {
        ref: current.group,
        cache,
        service,
        now: () => nowEpochMs,
        passTime: (durationMs) => {
            nowEpochMs += durationMs;
        },
        current: () => current,
        setCurrent: (snapshot) => {
            current = snapshot;
        },
        renewLeases: (renewed) => {
            current = renewSessions(current, renewed, nowEpochMs);
        },
        holdNextCurrentRead: () => {
            const { promise, resolve } = Promise.withResolvers<void>();
            held = promise;
            return { release: resolve };
        },
        resolveReceivers: () =>
            (resolver.resolveBroadcastRecipients?.('room', createRoomMessage(current)) ?? [])
                .map((recipient) => recipient.connectionId)
    };
}

function createLeasedRoom(snapshotVersion: number, sessionIds: readonly string[], nowEpochMs: number): GroupSnapshot {
    return renewSessions(createGroupSnapshot(snapshotVersion, sessionIds), sessionIds, nowEpochMs);
}

function renewSessions(snapshot: GroupSnapshot, sessionIds: readonly string[], nowEpochMs: number): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) =>
            sessionIds.includes(session.sessionId)
                ? { ...session, lastHeartbeatAtEpochMs: nowEpochMs, expiresAtEpochMs: nowEpochMs + LEASE_MS }
                : session
        )
    };
}

function toLiveRoom(snapshot: GroupSnapshot, nowEpochMs: number): GroupSnapshot {
    const activeSessions = snapshot.activeSessions.filter((session) => session.expiresAtEpochMs > nowEpochMs);
    return { ...snapshot, activeSessions, onlineMemberCount: activeSessions.length };
}

function createRoomWithout(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    const activeSessions = snapshot.activeSessions.filter((session) => session.sessionId !== sessionId);
    return { ...toNextPresenceRevision(snapshot), activeSessions, onlineMemberCount: activeSessions.length };
}

function createMovedRoom(snapshot: GroupSnapshot, sessionId: string, connectionGenerationId: string): GroupSnapshot {
    return {
        ...toNextPresenceRevision(snapshot),
        activeSessions: snapshot.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, connectionGenerationId } : session)
    };
}

function toNextPresenceRevision(snapshot: GroupSnapshot): GroupSnapshot {
    return {
        ...snapshot,
        causalRevision: { ...snapshot.causalRevision, presenceRevision: snapshot.causalRevision.presenceRevision + 1 }
    };
}

function createOpenSockets(sessionIds: readonly string[]): JsonWebSocketServer {
    const server = new JsonWebSocketServer();
    for (const id of sessionIds) {
        const socket = new TestWebSocket(`ws://quiet-room/${id}`);
        attachTestWebSocket(server, new ConnectionContext({ id, socket, generationId: `ws-generation-${id}` }));
        socket.open();
    }
    return server;
}

function createRoomMessage(room: GroupSnapshot) {
    const { applicationId, workspaceId, groupId } = room.group;
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: newALRoute('room.chat', groupId, 'chat-1'),
        scope: 'room',
        typeId: 'room.chat.v1',
        resource: { text: 'hello' },
        options: { ttlMs: 60_000, groupRef: { applicationId, workspaceId, groupId } }
    });
}
