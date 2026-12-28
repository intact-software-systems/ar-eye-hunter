import type { GroupMutationReceipt } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { SESSIONS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStatePresenceSessionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import { toSessionPurgeAfterEpochMs } from '@shared-server/rallar-system/presence/session-expiry.ts';
import { ROOM_EVENTS_NAMESPACE } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { captureGroupPresencePolicy } from '@shared-web/browser/session/group-presence-policy.ts';
import { ROOM_CLOCKS_METADATA_KEY } from '@shared/api/group-deadlines/room-clock.ts';
import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import type { Group, GroupPresenceSession } from '@shared/api/group-types.ts';
import { createRoomEvent } from '@shared/api/room-events/room-event.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import { groupRef, SCOPE } from '../mutation/group-mutation-test-runtime.ts';
import { convergeSummaryForTest, createMaintenance, createService, seedOpenGroup } from './group-presence-test-runtime.ts';

const ROOM = 'court';
const LEASE_MS = 11_000;
/** Carol's lease, which carol stops renewing, ends here after the room's base time; the others' leases end later. */
const SILENT_LEASE_END = 5_000;
/** When every member entered the room, after its base time. */
const ENTERED = 20;
const THREE_PLAYERS = ['alice', 'bob', 'carol'] as const;

interface RenewalTiming {
    readonly sentOffset: number;
    readonly leaseMs: number;
}

interface PresentRoom {
    readonly database: GroupBarrierRepository;
    readonly base: number;
    /** Sent when it is attempted, for a lease of 11 s, unless the timing says otherwise. */
    renew(principalId: string, attemptOffset: number, timing?: Partial<RenewalTiming>): Promise<GroupMutationReceipt>;
    /** Runs the summary work with a worker whose clock reads the offset. */
    converge(offset: number, beforeWrite?: () => Promise<void>): Promise<void>;
    listed(): Promise<readonly string[]>;
    /** The work ids one renewal of each named member queues, in order. */
    renewAll(principalIds: readonly string[], offset: number): Promise<readonly string[]>;
}

afterEach(() => {
    vi.restoreAllMocks();
});

async function createPresentRoom(
    players: readonly string[] = THREE_PLAYERS,
    silent: readonly string[] = ['carol'],
    otherLeaseEnd = 120_000
): Promise<PresentRoom> {
    const database = new GroupBarrierRepository();
    const base = Date.now();
    await seedOpenGroup(database, ROOM, players.length);
    const serviceAt = (offset: number) => {
        vi.spyOn(Date, 'now').mockReturnValue(base + offset);
        return createService({
            runtimeRepository: database,
            nowEpochMs: base + offset,
            attemptCount: 1,
            injectedRandomId: () => crypto.randomUUID(),
            timing: undefined
        });
    };
    for (const principalId of players.filter((player) => player !== 'alice')) {
        await serviceAt(10).joinGroup(SCOPE, ROOM, { actorPrincipalId: principalId, requestId: `join-${principalId}` });
    }
    for (const principalId of players) {
        await serviceAt(ENTERED).connectPresenceSession(SCOPE, ROOM, `${principalId}-session`, {
            actorPrincipalId: principalId,
            actorSessionId: `${principalId}-session`,
            principalId,
            generationId: `presence-${principalId}`,
            connectionGenerationId: `socket-${principalId}`,
            publicationKey: null,
            expiresAtEpochMs: base + (silent.includes(principalId) ? SILENT_LEASE_END : otherLeaseEnd),
            requestId: `connect-${principalId}`
        });
    }
    const converge: PresentRoom['converge'] = async (offset, beforeWrite) => {
        vi.spyOn(Date, 'now').mockReturnValue(base + offset);
        const work = new GroupPresenceSummaryWork({
            outboxQueueReader: new OutboxQueueReader(new InMemoryQueueBox()),
            recomputeDebounceMs: 0,
            recomputeMaxWaitMs: 0,
            runtimeRepository: database,
            now: () => base + offset,
            serviceId: 'summary-worker',
            senderPeerId: 'ws-server'
        });
        const read = work.read.bind(work);
        work.read = async (...input) => {
            const result = await read(...input);
            await beforeWrite?.();
            return result;
        };
        await convergeSummaryForTest({
            work,
            runtime: database,
            ref: groupRef(ROOM),
            commandId: `converge-${offset}`,
            nowEpochMs: base + offset
        });
    };
    await converge(30);
    const renew: PresentRoom['renew'] = async (principalId, attemptOffset, { sentOffset = attemptOffset, leaseMs = LEASE_MS } = {}) =>
        await serviceAt(attemptOffset).heartbeatPresenceSessionReceipt(SCOPE, ROOM, `${principalId}-session`, {
            generationId: `presence-${principalId}`,
            publicationKey: null,
            actorPrincipalId: principalId,
            lastHeartbeatAtEpochMs: base + sentOffset,
            expiresAtEpochMs: base + sentOffset + leaseMs,
            requestId: `renew-${principalId}-${attemptOffset}`
        });
    return {
        database,
        base,
        converge,
        renew,
        renewAll: async (principalIds, offset) => {
            const outboxIds: string[] = [];
            for (const principalId of principalIds) {
                outboxIds.push(...(await renew(principalId, offset)).outboxIds);
            }
            return outboxIds;
        },
        listed: async () =>
            (await createTestGroupStateRepository(database).findPresenceSummaryEntry(groupRef(ROOM)))!.value
                .activePrincipalIds.toSorted()
    };
}

describe('a renewal in a room where another member stopped renewing', () => {
    it('queues no summary work while every listed lease still runs', async () => {
        const room = await createPresentRoom();

        expect((await room.renew('alice', SILENT_LEASE_END - 2)).outboxIds).toEqual([]);
        expect((await room.renew('bob', SILENT_LEASE_END - 1)).outboxIds).toEqual([]);
    });

    it('queues it at the very instant the lease ends', async () => {
        const room = await createPresentRoom();

        expect((await room.renew('alice', SILENT_LEASE_END)).outboxIds).toHaveLength(1);
    });

    it('still queues it 59 s after the lease ended', async () => {
        const room = await createPresentRoom();

        expect((await room.renew('alice', SILENT_LEASE_END + 59_000)).outboxIds).toHaveLength(1);
    });

    it('queues none for a member whose lease in a room of a longer name ended', async () => {
        const room = await createPresentRoom();
        await storeSession(room, 'court2', 'carol-session', (session) => ({ ...session, expiresAtEpochMs: room.base + SILENT_LEASE_END - 1 }));

        expect((await room.renew('alice', SILENT_LEASE_END - 1)).outboxIds).toEqual([]);
    });

    it('succeeds beside an unreadable ended row of a session the summary does not list', async () => {
        const room = await createPresentRoom();
        await storeSession(room, ROOM, 'unlisted-session', () => ({}));

        expect((await room.renew('alice', SILENT_LEASE_END - 1)).outboxIds).toEqual([]);
        expect((await room.renew('alice', SILENT_LEASE_END + 1)).outboxIds).toHaveLength(1);
    });

    it('queues it once the lease ended, until the summary no longer lists the member', async () => {
        const room = await createPresentRoom();

        expect((await room.renew('alice', SILENT_LEASE_END + 1)).outboxIds).toHaveLength(1);
        await room.converge(SILENT_LEASE_END + 2);

        expect(await room.listed()).toEqual(['alice', 'bob']);
        expect((await room.renew('bob', SILENT_LEASE_END + 3)).outboxIds).toEqual([]);
        expect((await room.renew('alice', SILENT_LEASE_END + 4)).outboxIds).toEqual([]);
    });

    it.each([[8, 7], [200, 8]])('of %i members queues at most %i works for the departure while none has run', async (size, expected) => {
        const players = [...THREE_PLAYERS, ...Array.from({ length: size - THREE_PLAYERS.length }, (_, index) => `player-${index}`)];
        const present = players.filter((player) => player !== 'carol');
        const room = await createPresentRoom(players);

        expect(await room.renewAll(present, SILENT_LEASE_END - 1)).toEqual([]);
        expect(await room.renewAll(present, SILENT_LEASE_END + 1)).toHaveLength(expected);
        await room.converge(SILENT_LEASE_END + 2);

        expect(await room.listed()).toEqual(present.toSorted());
        expect(await room.renewAll(present, SILENT_LEASE_END + 3)).toEqual([]);
    }, 60_000);

    it('queues it when the first members the summary lists are the ones who left', async () => {
        const players = ['alice', ...Array.from({ length: 11 }, (_, index) => `player-${index}`)];
        const listedOrder = (await (await createPresentRoom(players, [])).database.findAllEntries('group-state:presence-summaries'))
            .flatMap((entry) => (JSON.parse(entry.value) as { activeSessionIds: string[]; }).activeSessionIds)
            .map((sessionId) => sessionId.replace(/-session$/u, ''));
        const present = listedOrder.slice(9);
        const room = await createPresentRoom(players, listedOrder.slice(0, 9));

        expect(await room.renewAll(present, SILENT_LEASE_END + 1)).toHaveLength(3);
        await room.converge(SILENT_LEASE_END + 2);

        expect(await room.listed()).toEqual(present.toSorted());
    });

    it('leaves a member who disconnected to the work that disconnect queued', async () => {
        const room = await createPresentRoom();
        const maintenance = createMaintenance(room.database, room.base + SILENT_LEASE_END + 1);
        await storeEventRoom(room);
        expect(await maintenance.expireExpiredPresenceSessions(room.base + SILENT_LEASE_END + 1)).toHaveLength(1);

        expect((await room.renew('alice', SILENT_LEASE_END + 2)).outboxIds).toEqual([]);
    });
});

/** Stores a row beside the room's own, made from carol's session, whose lease ended just before carol's. */
async function storeSession(
    room: PresentRoom,
    groupId: string,
    sessionId: string,
    toValue: (carol: GroupPresenceSession) => object
): Promise<void> {
    const carol = await createTestGroupStateRepository(room.database).findPresenceSession({ ...groupRef(ROOM), sessionId: 'carol-session' });
    await room.database.upsert({
        namespace: SESSIONS_NAMESPACE,
        key: groupStatePresenceSessionStorageKey({ ...groupRef(groupId), sessionId }),
        value: JSON.stringify(toValue({ ...carol!, groupId, sessionId })),
        expireAtTimestamp: toSessionPurgeAfterEpochMs(room.base + SILENT_LEASE_END - 1)
    });
}

/** The room becomes the lobby of a running event. */
async function storeEventRoom(room: PresentRoom): Promise<void> {
    const closesAt = room.base + 3_600_000;
    const event = createRoomEvent({
        lobby: groupRef(ROOM),
        organizerId: 'alice',
        nowEpochMs: room.base,
        command: { action: 'create', courts: [{ groupId: 'match-court', capacity: 2 }], closesAt, emptyReturnWindowMs: 900_000 }
    });
    await room.database.upsert({
        namespace: ROOM_EVENTS_NAMESPACE,
        key: groupStateGroupStorageKey(event.lobby),
        value: JSON.stringify(event),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    });
    await storeRoom(room.database, {
        eventRoom: { lobbyGroupId: ROOM, emptyReturnWindowMs: 900_000, organizerPlaying: false },
        expiresAtEpochMs: closesAt
    });
}

async function storePausedRoom(room: PresentRoom): Promise<void> {
    await storeRoom(room.database, {
        metadata: {
            [GROUP_RETENTION_METADATA_KEY]: { mode: 'temporary', reconnectGraceMs: 600_000, emptyPresenceFingerprint: null },
            [ROOM_CLOCKS_METADATA_KEY]: [{
                name: 'match',
                phase: 'warmup',
                revision: 2,
                startedAtRevision: 1,
                startedBy: 'director',
                startedAtEpochMs: room.base,
                status: 'paused',
                remainingMs: 40_000,
                pausedAtEpochMs: room.base,
                successor: null
            }]
        }
    });
}

describe('a room that keeps the rows of members whose lease ended', () => {
    it.each([
        ['an event room', storeEventRoom],
        ['a paused room', storePausedRoom]
    ])('%s queues no work once the departure is announced, and stops reading the row a sweep later', async (_label, store) => {
        const room = await createPresentRoom();
        await store(room);
        expect((await room.renew('alice', SILENT_LEASE_END + 1)).outboxIds).toHaveLength(1);
        await room.converge(SILENT_LEASE_END + 2);
        await createMaintenance(room.database, room.base + SILENT_LEASE_END + 3)
            .expireExpiredPresenceSessions(room.base + SILENT_LEASE_END + 3);
        await room.converge(SILENT_LEASE_END + 4);

        expect(await room.renewAll(['alice', 'bob'], SILENT_LEASE_END + 5)).toEqual([]);
        await room.renewAll(['alice', 'bob'], SILENT_LEASE_END + 53_000);
        const rowsRead = vi.spyOn(room.database, 'readRuntimeStateBatch');
        expect((await room.renew('alice', SILENT_LEASE_END + 60_001)).outboxIds).toEqual([]);
        const selections = (await Promise.all(rowsRead.mock.results.map(async ({ value }) => await value))).flat();

        expect((await room.database.findAllEntries('group-state:sessions')).map((entry) => entry.key.split('session=')[1]))
            .toContain('carol-session');
        expect(selections.find((selection) => selection.selectorId === 'ended-sessions')?.entries).toEqual([]);
    });
});

async function storeRoom(database: GroupBarrierRepository, change: Partial<Pick<Group, 'eventRoom' | 'metadata' | 'expiresAtEpochMs'>>): Promise<void> {
    const repository = createTestGroupStateRepository(database);
    const stored = await repository.findGroupEntry(groupRef(ROOM));
    const result = await repository.updateGroup({ ...stored!.value, ...change }, stored!.entry.revision);
    expect(result.status).not.toBe('conflict');
}

describe('a room at rest', () => {
    // Each request takes the whole timeout each way, the latest a renewal on time can arrive.
    it.each([
        { leaseMs: 2_000, renewalIntervalMs: 1_000, requestTimeoutMs: 300, retryMs: 50 },
        { leaseMs: 1_000, renewalIntervalMs: 550, requestTimeoutMs: 100, retryMs: 50 },
        { leaseMs: 11_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 250 }
    ])('queues no work when all renew on time under a lease of $leaseMs ms renewed every $renewalIntervalMs ms', async (policy) => {
        const { leaseMs, renewalIntervalMs, requestTimeoutMs } = captureGroupPresencePolicy(policy)!;
        const room = await createPresentRoom(THREE_PLAYERS, [], ENTERED + leaseMs);
        const queued: string[] = [];

        for (let round = 1; round <= 10; round += 1) {
            const sentOffset = ENTERED + round * (renewalIntervalMs + requestTimeoutMs);
            for (const principalId of THREE_PLAYERS) {
                queued.push(...(await room.renew(principalId, sentOffset + requestTimeoutMs, { sentOffset, leaseMs })).outboxIds);
            }
        }

        expect(queued).toEqual([]);
    });

    it.each([
        [2_000, 200],
        [11_000, 1_000]
    ])('queues it for a renewal under a lease of %i ms only in its last %i ms', async (leaseMs, lastMs) => {
        const leaseEnd = ENTERED + leaseMs;
        const room = await createPresentRoom(THREE_PLAYERS, [], leaseEnd);

        expect((await room.renew('alice', leaseEnd - lastMs - 1)).outboxIds).toEqual([]);
        expect((await room.renew('bob', leaseEnd - lastMs)).outboxIds).toHaveLength(1);
    });
});

describe('API processes whose clocks differ', () => {
    it('keeps a member whose lease only the renewing process sees as ended', async () => {
        const room = await createPresentRoom();
        const ahead = 3_000;

        const queued = await room.renewAll(['alice', 'bob'], SILENT_LEASE_END - 2_000 + ahead);
        expect(queued).toHaveLength(2);
        await room.converge(SILENT_LEASE_END - 2_000);

        expect(await room.listed()).toEqual(['alice', 'bob', 'carol']);
    });

    it.each([-5_000, 5_000])('keeps every member who renews when one process runs %i ms from the other', async (skew) => {
        const room = await createPresentRoom();

        for (let second = 1; second <= 30; second += 1) {
            const offset = second * 1_000;
            await room.renew('carol', offset);
            await room.renew('alice', offset + skew, { sentOffset: offset });
            await room.renew('bob', offset);
            await room.converge(offset + skew);
            await room.converge(offset);
            expect(await room.listed()).toEqual(['alice', 'bob', 'carol']);
        }
    });
});

describe('a late renewal of the member another renewal found lapsed', () => {
    it('keeps the member when it commits before the queued summary work reads', async () => {
        const room = await createPresentRoom();
        expect((await room.renew('alice', SILENT_LEASE_END + 1)).outboxIds).toHaveLength(1);

        await room.renew('carol', SILENT_LEASE_END + 2);
        await room.converge(SILENT_LEASE_END + 3);

        expect(await room.listed()).toEqual(['alice', 'bob', 'carol']);
    });

    it('queues work that lists the member again when it commits after the lease ended and between that read and its write', async () => {
        const room = await createPresentRoom();
        await room.renew('alice', SILENT_LEASE_END + 1);

        let late: GroupMutationReceipt | undefined;
        await room.converge(SILENT_LEASE_END + 2, async () => {
            late = await room.renew('carol', SILENT_LEASE_END + 2);
        });
        expect(late?.outboxIds).toHaveLength(1);
        await room.converge(SILENT_LEASE_END + 3);

        expect(await room.listed()).toEqual(['alice', 'bob', 'carol']);
    });

    it('queues work that lists the member again when the attempt began in the last instant of the old lease', async () => {
        const room = await createPresentRoom();
        await room.renew('alice', SILENT_LEASE_END + 1);

        let late: GroupMutationReceipt | undefined;
        await room.converge(SILENT_LEASE_END + 2, async () => {
            late = await room.renew('carol', SILENT_LEASE_END - 1);
        });
        expect(await room.listed()).toEqual(['alice', 'bob']);
        expect(late?.outboxIds).toHaveLength(1);
        await room.converge(SILENT_LEASE_END + 3);

        expect(await room.listed()).toEqual(['alice', 'bob', 'carol']);
    });

    it('lists the member again one renewal later when the attempt began earlier than that and committed after the lease ended', async () => {
        const room = await createPresentRoom();
        await room.renew('alice', SILENT_LEASE_END + 1);

        await room.converge(SILENT_LEASE_END + 2, async () => {
            expect((await room.renew('carol', SILENT_LEASE_END - 1_001)).outboxIds).toEqual([]);
        });
        expect(await room.listed()).toEqual(['alice', 'bob']);

        expect((await room.renew('carol', SILENT_LEASE_END + 100)).outboxIds).toHaveLength(1);
        await room.converge(SILENT_LEASE_END + 101);
        expect(await room.listed()).toEqual(['alice', 'bob', 'carol']);
    });
});
