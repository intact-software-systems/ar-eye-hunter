import type { GroupMutationReceipt } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import {
    decideGroupSnapshotCausalRevision,
    toGroupSnapshotWithLaterLeases
} from '@shared/repository/group-state-snapshot-revision.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import type { GroupStateTestService } from '../group-state-test-runtime.ts';
import {
    convergeSummaryForTest,
    createService,
    requireSnapshot,
    seedOpenGroup
} from '../presence/group-presence-test-runtime.ts';
import { groupRef, SCOPE } from './group-mutation-test-runtime.ts';

const ROOM = 'court';
const BASE_EPOCH_MS = Date.UTC(2026, 0, 1);
/** Long enough that a renewal on time is well clear of the last instant of its lease, where it queues work (RM12). */
const LEASE_MS = 11_000;
const RECONNECT_WINDOW_MS = 100;
/** The director's first lease ends here, counted from the room's base time. */
const FIRST_LEASE_END = 13_000;
/** The lease of carol, who never renews it. */
const SILENT_GUEST_LEASE_END = 40_000;

interface DirectedRoom {
    readonly database: GroupBarrierRepository;
    readonly base: number;
    serviceAt(offset: number): GroupStateTestService;
    snapshot(): Promise<GroupSnapshot>;
}

afterEach(() => {
    vi.restoreAllMocks();
});

/** The group reads take the wall clock, not the service's, so both stand at the offset of the service last made. */
function setClock(nowEpochMs: number): void {
    vi.spyOn(Date, 'now').mockReturnValue(nowEpochMs);
}

function actorOf(principalId: string) {
    return { actorPrincipalId: principalId, actorSessionId: `${principalId}-session` };
}

/** A room whose director is bob, holding a lease to FIRST_LEASE_END, with alice and carol present as players. */
async function createDirectedRoom(): Promise<DirectedRoom> {
    const database = new GroupBarrierRepository();
    const base = BASE_EPOCH_MS;
    database.nowEpochMs = () => base;
    await seedOpenGroup(database, ROOM);
    const serviceAt = (offset: number) => {
        setClock(base + offset);
        return createService({
            runtimeRepository: database,
            nowEpochMs: base + offset,
            attemptCount: 1,
            injectedRandomId: () => crypto.randomUUID(),
            timing: undefined
        });
    };
    const service = serviceAt(2_000);
    for (const principalId of ['bob', 'carol']) {
        await service.joinGroup(SCOPE, ROOM, { actorPrincipalId: principalId, requestId: `join-${principalId}` });
    }
    for (const principalId of ['alice', 'bob', 'carol'] as const) {
        const actor = actorOf(principalId);
        await service.connectPresenceSession(SCOPE, ROOM, actor.actorSessionId, {
            ...actor,
            principalId,
            generationId: `presence-${principalId}`,
            connectionGenerationId: `socket-${principalId}`,
            publicationKey: null,
            expiresAtEpochMs: base + { alice: 60_000, bob: FIRST_LEASE_END, carol: SILENT_GUEST_LEASE_END }[principalId],
            requestId: `connect-${principalId}`
        });
    }
    const room = { database, base, serviceAt, snapshot: async () => await requireSnapshot(database, ROOM) };
    await configure(room);
    await serviceAt(2_010).appointDirector(SCOPE, ROOM, {
        ...actorOf('alice'),
        requestId: 'appoint',
        succession: {
            operation: 'appoint',
            expectedDirectorEpoch: 0,
            targetPrincipalId: 'bob',
            targetSessionId: 'bob-session'
        }
    });
    await converge(room);
    return room;
}

async function configure(room: Pick<DirectedRoom, 'serviceAt'>): Promise<void> {
    await room.serviceAt(2_005).appointDirector(SCOPE, ROOM, {
        ...actorOf('alice'),
        requestId: 'configure',
        succession: {
            operation: 'configure',
            expectedDirectorEpoch: 0,
            expectedRevision: 0,
            reconnectWindowMs: RECONNECT_WINDOW_MS,
            deputyWindowMs: 0,
            deputyPrincipalId: null
        }
    });
}

async function converge(room: Pick<DirectedRoom, 'database' | 'base'>, offset = 2_020): Promise<void> {
    const nowEpochMs = room.base + offset;
    setClock(nowEpochMs);
    await convergeSummaryForTest({
        work: new GroupPresenceSummaryWork({
            outboxQueueReader: new OutboxQueueReader(new InMemoryQueueBox()),
            recomputeDebounceMs: 0,
            recomputeMaxWaitMs: 0,
            runtimeRepository: room.database,
            now: () => nowEpochMs,
            serviceId: 'summary-worker',
            senderPeerId: 'ws-server'
        }),
        runtime: room.database,
        ref: groupRef(ROOM),
        commandId: `converge-${offset}`,
        nowEpochMs
    });
}

async function renew(room: DirectedRoom, offset: number, principalId = 'bob'): Promise<GroupMutationReceipt> {
    return await room.serviceAt(offset).heartbeatPresenceSessionReceipt(SCOPE, ROOM, `${principalId}-session`, {
        generationId: `presence-${principalId}`,
        publicationKey: null,
        actorPrincipalId: principalId,
        lastHeartbeatAtEpochMs: room.base + offset,
        expiresAtEpochMs: room.base + offset + LEASE_MS,
        requestId: `renew-${principalId}-${offset}`
    });
}

async function claim(room: DirectedRoom, offset: number, principalId = 'alice') {
    return await room.serviceAt(offset).appointDirector(SCOPE, ROOM, {
        ...actorOf(principalId),
        requestId: `claim-${principalId}-${offset}`,
        succession: { operation: 'claim-player', expectedDirectorEpoch: 1 }
    });
}

async function readSuccession(room: DirectedRoom) {
    const succession = readRoomDirectorSuccession((await room.snapshot()).group.metadata);
    if (!succession) {
        throw new Error('The room has no director succession');
    }
    return succession;
}

async function readDirector(room: DirectedRoom) {
    return readRallarGroupDirectorAppointment((await room.snapshot()).group.metadata);
}

describe('a renewal that only moves the director lease', () => {
    it('stores the later lease, keeps the room revision and queues no event', async () => {
        const room = await createDirectedRoom();
        const before = await room.snapshot();
        const succession = await readSuccession(room);
        expect(succession.directorLeaseExpiresAtEpochMs).toBe(room.base + FIRST_LEASE_END);

        const receipt = await renew(room, 3_000);

        const after = await room.snapshot();
        expect(await readSuccession(room)).toEqual({
            ...succession,
            directorLeaseExpiresAtEpochMs: room.base + 3_000 + LEASE_MS
        });
        expect(receipt).toMatchObject({ outcome: 'applied', causalRevision: before.causalRevision, outboxIds: [] });
        expect(after.causalRevision).toEqual(before.causalRevision);
        expect(after.group).toEqual({ ...before.group, metadata: after.group.metadata });
        expect(decideGroupSnapshotCausalRevision(before, after)).toBe('duplicate');
        const event = (await createTestGroupStateRepository(room.database).listEvents(groupRef(ROOM))).at(-1);
        expect(event).toMatchObject({ eventType: 'session-heartbeat', causalRevision: before.causalRevision });
        expect(event?.payload).not.toHaveProperty('directorPresenceChanged');
    });

    it('still publishes the loss and the recovery a late renewal settles', async () => {
        const room = await createDirectedRoom();
        const before = await room.snapshot();

        const recovered = await renew(room, FIRST_LEASE_END + RECONNECT_WINDOW_MS - 1);

        const after = await room.snapshot();
        expect(recovered.outboxIds).toHaveLength(1);
        expect(after.group.snapshotVersion).toBe(before.group.snapshotVersion + 1);
        expect((await readSuccession(room)).loss).toBeNull();
        const event = (await createTestGroupStateRepository(room.database).listEvents(groupRef(ROOM))).at(-1);
        expect(event?.payload).toHaveProperty('directorPresenceChanged', true);

        const lost = await renew(room, 30_000);

        expect(lost.outboxIds).toHaveLength(1);
        expect((await room.snapshot()).group.snapshotVersion).toBe(before.group.snapshotVersion + 2);
        expect((await readSuccession(room)).loss?.directorEpoch).toBe(1);
    });

    it('announces the shorter lease of a reconnected director, which the longer one never replaces', async () => {
        const room = await createDirectedRoom();
        await renew(room, 3_000);
        const before = await room.snapshot();
        const succession = await readSuccession(room);

        await room.serviceAt(3_010).connectPresenceSession(SCOPE, ROOM, 'bob-session', {
            ...actorOf('bob'),
            principalId: 'bob',
            generationId: 'presence-bob-again',
            connectionGenerationId: 'socket-bob-again',
            publicationKey: null,
            expiresAtEpochMs: room.base + 3_010 + 100,
            requestId: 'reconnect-bob'
        });

        const after = await room.snapshot();
        expect(after.causalRevision.groupRevision).toBe(before.causalRevision.groupRevision + 1);
        expect(await readSuccession(room)).toEqual({
            ...succession,
            directorLeaseExpiresAtEpochMs: room.base + 3_010 + 100
        });
        const event = (await createTestGroupStateRepository(room.database).listEvents(groupRef(ROOM))).at(-1);
        expect(event).toMatchObject({ eventType: 'session-connected', payload: { directorPresenceChanged: true } });
        expect(toGroupSnapshotWithLaterLeases(after, before).group).toEqual(after.group);
    });

    it.each(['alice', 'bob'])('queues the work that announces a silent guest only at the renewal of %s after the lease end', async (announcer) => {
        const room = await createDirectedRoom();
        const before = await room.snapshot();
        for (const offset of [3_000, 12_000, 21_000, 30_000, SILENT_GUEST_LEASE_END - 1]) {
            expect((await renew(room, offset, 'bob')).outboxIds).toEqual([]);
            expect((await renew(room, offset, 'alice')).outboxIds).toEqual([]);
        }

        const noticed = await renew(room, SILENT_GUEST_LEASE_END, announcer);

        expect(noticed.outboxIds).toHaveLength(1);
        expect(noticed.causalRevision).toEqual(before.causalRevision);
        const event = (await createTestGroupStateRepository(room.database).listEvents(groupRef(ROOM))).at(-1);
        expect(event?.payload).not.toHaveProperty('directorPresenceChanged');

        await converge(room, SILENT_GUEST_LEASE_END + 1);
        const after = await room.snapshot();
        expect(after.activeSessions.map((session) => session.principalId).toSorted()).toEqual(['alice', 'bob']);
        expect(after.causalRevision).toEqual({
            groupRevision: before.causalRevision.groupRevision,
            presenceRevision: before.causalRevision.presenceRevision + 1
        });
        expect((await readSuccession(room)).loss).toBeNull();
        expect((await renew(room, SILENT_GUEST_LEASE_END + 2, 'bob')).outboxIds).toEqual([]);
        expect((await renew(room, SILENT_GUEST_LEASE_END + 3, 'alice')).outboxIds).toEqual([]);
    });

    it('publishes an appointment, a new policy and a disconnect', async () => {
        const room = await createDirectedRoom();
        const appointed = await room.snapshot();
        await renew(room, 3_000);
        await room.serviceAt(3_010).appointDirector(SCOPE, ROOM, {
            ...actorOf('alice'),
            requestId: 'reconfigure',
            succession: {
                operation: 'configure',
                expectedDirectorEpoch: 1,
                expectedRevision: (await readSuccession(room)).revision,
                deputyPrincipalId: 'carol'
            }
        });
        expect((await room.snapshot()).group.snapshotVersion).toBe(appointed.group.snapshotVersion + 1);

        await room.serviceAt(3_020).disconnectPresenceSession(SCOPE, ROOM, 'bob-session', {
            actorPrincipalId: 'bob',
            principalId: 'bob',
            generationId: 'presence-bob',
            reason: 'closed',
            requestId: 'close'
        });
        expect((await room.snapshot()).group.snapshotVersion).toBe(appointed.group.snapshotVersion + 2);
        expect((await readSuccession(room)).loss?.lostAtEpochMs).toBe(room.base + 3_020);
    });
});

describe('a claim after silent renewals', () => {
    it('is refused until the renewed lease and its window have ended, and accepted then', async () => {
        const room = await createDirectedRoom();
        await renew(room, 3_000);
        await renew(room, 8_000);
        const windowEnd = 8_000 + LEASE_MS + RECONNECT_WINDOW_MS;

        // The first lease and the first renewal are long over by now.
        await expect(claim(room, windowEnd - 1)).rejects.toMatchObject({ code: 'group-mutation-rejected' });
        expect(await readDirector(room)).toMatchObject({ principalId: 'bob', epoch: 1 });
        await claim(room, windowEnd);
        expect(await readDirector(room)).toMatchObject({ principalId: 'alice', epoch: 2 });
    });

    it('conflicts with a renewal that commits between its read and its commit, and is refused on redelivery', async () => {
        const room = await createDirectedRoom();
        const due = FIRST_LEASE_END + RECONNECT_WINDOW_MS;
        const held = room.database.holdNextGroupReadFor(await readGroupRowKey(room));
        const claiming = claim(room, due);
        await held.firstArrival;
        // Another server process whose clock is behind still sees the lease running.
        await renew(room, 12_990);
        held.release();

        await expect(claiming).rejects.toMatchObject({ code: 'runtime-state-write-conflict' });
        await expect(claim(room, due)).rejects.toMatchObject({ code: 'group-mutation-rejected' });
        expect(await readDirector(room)).toMatchObject({ principalId: 'bob', epoch: 1 });
    });

    it('wins over a renewal it commits before, which then leaves the new director in place', async () => {
        const room = await createDirectedRoom();
        const held = room.database.holdNextGroupReadFor(await readGroupRowKey(room));
        const renewing = renew(room, 12_990);
        await held.firstArrival;
        await claim(room, FIRST_LEASE_END + RECONNECT_WINDOW_MS);
        held.release();

        await expect(renewing).rejects.toMatchObject({ code: 'runtime-state-write-conflict' });
        const claimed = await room.snapshot();
        await renew(room, 12_990);
        expect(await readDirector(room)).toMatchObject({ principalId: 'alice', epoch: 2 });
        expect((await room.snapshot()).group.metadata).toEqual(claimed.group.metadata);
    });

    it('gives one director to two simultaneous claimants', async () => {
        const room = await createDirectedRoom();
        await renew(room, 3_000);
        const due = 3_000 + LEASE_MS + RECONNECT_WINDOW_MS;
        room.database.armGroupReadBarrier(2);
        const race = await Promise.allSettled([claim(room, due, 'alice'), claim(room, due, 'carol')]);

        expect(race.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        const loser = race[0].status === 'rejected' ? 'alice' : 'carol';
        await expect(claim(room, due, loser)).rejects.toMatchObject({ code: 'room-director-changed' });
        expect(await readDirector(room)).toMatchObject({ principalId: loser === 'alice' ? 'carol' : 'alice', epoch: 2 });
    });
});

async function readGroupRowKey(room: DirectedRoom): Promise<string> {
    const entry = (await room.database.findAllEntries('group-state:groups'))[0];
    if (!entry) {
        throw new Error('Missing group row');
    }
    return entry.key;
}
