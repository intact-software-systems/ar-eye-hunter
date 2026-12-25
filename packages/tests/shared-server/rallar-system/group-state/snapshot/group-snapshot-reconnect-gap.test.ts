import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { selectGroupTopologyPlanningSnapshot } from '@shared-server/rallar-system/topology/planning/select-group-topology-planning-snapshot.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { decideGroupSnapshotCausalRevision } from '@shared/repository/group-state-snapshot-revision.ts';
import { describe, expect, it } from 'vitest';

import { SCOPE } from '../mutation/group-mutation-test-runtime.ts';
import { createReconnectGapRoom, RECONNECT_GAP_ROOM_REF, type ReconnectGapRoom } from './reconnect-gap-fixture.ts';

const { groupId } = RECONNECT_GAP_ROOM_REF;

const SNAPSHOT_READS: readonly (readonly [string, (groups: GroupStateRepository) => Promise<GroupSnapshot | undefined>])[] = [
    ['readSnapshot', async (groups) => await groups.readSnapshot(RECONNECT_GAP_ROOM_REF)],
    ['listSnapshots', async (groups) => (await groups.listSnapshots(SCOPE))[0]],
    ['listSnapshotsPage', async (groups) => (await groups.listSnapshotsPage(SCOPE, { limit: 10 })).snapshots[0]]
];

describe('a room GET between a reconnect and the presence summary that follows it', () => {
    it('still lists the session, as the revision it names already had it', async () => {
        const room = await createReconnectGapRoom();
        const before = await room.get();
        await room.connect('alice', 2, 2_000);

        const between = await room.get();

        expect(between.causalRevision).toEqual(before.causalRevision);
        expect(toPresentGenerations(between)).toEqual(['alice-generation-1', 'bob-generation-1']);
        expect(between.onlineMemberCount).toBe(2);

        await room.summarise(2_300);
        const after = await room.get();
        expect(after.causalRevision.presenceRevision).toBe(before.causalRevision.presenceRevision + 1);
        expect(toPresentGenerations(after)).toEqual(['alice-generation-2', 'bob-generation-1']);
    });

    it.each(SNAPSHOT_READS)('lists it through %s', async (_name, read) => {
        const room = await createReconnectGapRoom();
        await room.connect('alice', 2, 2_000);

        expect(toPresentGenerations((await read(room.groups))!)).toEqual(['alice-generation-1', 'bob-generation-1']);
    });

    it('answers the same content for one revision, so a reader and a layout plan holding it accept the answer', async () => {
        const room = await createReconnectGapRoom();
        const before = await room.get();
        await room.connect('alice', 2, 2_000);
        const between = await room.get();

        expect(decideGroupSnapshotCausalRevision(before, between)).toBe('duplicate');
        expect(selectGroupTopologyPlanningSnapshot(before, between).activeSessions.map((session) => session.sessionId))
            .toEqual(['session-alice', 'session-bob']);
    });

    it('gives the listed session the lease of its live row', async () => {
        const room = await createReconnectGapRoom();
        await room.connect('alice', 2, 2_000);

        expect((await room.get()).activeSessions[0]?.lastHeartbeatAtEpochMs).toBe(room.startedAtEpochMs + 2_000);
    });
});

type Ending = (room: ReconnectGapRoom) => Promise<void>;

const ENDINGS: readonly (readonly [string, Ending])[] = [
    ['disconnected', disconnectBob],
    ['kicked', async (room) => {
        await room.serviceAt(3_000).removeGroupMember(SCOPE, groupId, 'bob', { actorPrincipalId: 'alice', requestId: 'kick-bob' });
    }],
    ['banned', async (room) => {
        await room.serviceAt(3_000).banGroupMember(SCOPE, groupId, 'bob', { actorPrincipalId: 'alice', requestId: 'ban-bob' });
    }],
    ['left', async (room) => {
        await room.serviceAt(3_000).upsertMember(SCOPE, groupId, 'bob', { status: 'left', actorPrincipalId: 'bob', requestId: 'leave-bob' });
    }],
    ['closed room', async (room) => {
        await room.serviceAt(3_000).updateGroup(SCOPE, groupId, { status: 'archived', actorPrincipalId: 'alice', requestId: 'close' });
    }]
];

describe('a session that ended after its reconnect, before the summary followed', () => {
    it.each(ENDINGS)('is not listed: %s', async (_name, end) => {
        const room = await createReconnectGapRoom();
        await room.connect('bob', 2, 2_000);
        await end(room);

        expect((await room.get()).activeSessions.map((session) => session.sessionId)).not.toContain('session-bob');
    });

    it('is not listed: its new lease ran out', async () => {
        const room = await createReconnectGapRoom();
        await room.connectUntil({ principalId: 'bob', generation: 2, elapsedMs: 2_000, leaseEndMs: 3_000 });

        expect((await room.get()).activeSessions.map((session) => session.sessionId)).toEqual(['session-alice']);
    });

    it('is not listed: the stored row is another player\'s', async () => {
        const room = await createReconnectGapRoom();
        const stored = (await room.groups.listPresenceSessions(RECONNECT_GAP_ROOM_REF)).find((row) => row.sessionId === 'session-bob')!;
        await room.overwriteSession({
            ...stored,
            principalId: 'alice',
            generationId: 'later',
            generationVersion: stored.generationVersion + 1,
            connectedAtEpochMs: stored.connectedAtEpochMs + 1,
            lastHeartbeatAtEpochMs: stored.lastHeartbeatAtEpochMs + 1
        });

        expect((await room.get()).activeSessions.map((session) => session.sessionId)).toEqual(['session-alice']);
    });

    it('is not listed: the stored row is of an earlier generation than the summary', async () => {
        const room = await createReconnectGapRoom();
        const stored = (await room.groups.listPresenceSessions(RECONNECT_GAP_ROOM_REF)).find((row) => row.sessionId === 'session-bob')!;
        await room.overwriteSession({
            ...stored,
            generationId: 'earlier',
            generationVersion: stored.generationVersion - 1,
            connectedAtEpochMs: stored.connectedAtEpochMs - 1
        });

        expect((await room.get()).activeSessions.map((session) => session.sessionId)).toEqual(['session-alice']);
    });

    it.each([
        ['later', ['session-alice', 'session-bob']],
        ['0-earlier', ['session-alice']]
    ])('is judged by its generation id when the versions are equal: %s', async (generationId, listed) => {
        const room = await createReconnectGapRoom();
        const stored = (await room.groups.listPresenceSessions(RECONNECT_GAP_ROOM_REF)).find((row) => row.sessionId === 'session-bob')!;
        await room.overwriteSession({ ...stored, generationId });

        expect((await room.get()).activeSessions.map((session) => session.sessionId)).toEqual(listed);
    });

    it('is not listed: the room expired', async () => {
        const room = await createReconnectGapRoom();
        await room.connect('bob', 2, 2_000);
        await room.overwriteGroup({ expiresAtEpochMs: room.startedAtEpochMs + 3_000 });

        expect((await room.get()).activeSessions).toEqual([]);
    });

    // The read does not see the presence admission that a leave ends, so the stored row still counts until the summary.
    it.each([1, 2])('is listed only until the summary follows: left and joined again without presence, generation %i', async (generation) => {
        const room = await createReconnectGapRoom();
        if (generation === 2) {
            await room.connect('bob', 2, 2_000);
        }
        await room.serviceAt(3_000).upsertMember(SCOPE, groupId, 'bob', { status: 'left', actorPrincipalId: 'bob', requestId: 'leave-bob' });
        await room.serviceAt(4_000).upsertMember(SCOPE, groupId, 'bob', { status: 'active', actorPrincipalId: 'bob', requestId: 'again-bob' });
        expect(toPresentGenerations(await room.get())).toEqual(['alice-generation-1', 'bob-generation-1']);

        await room.summarise(5_000);

        expect(toPresentGenerations(await room.get())).toEqual(['alice-generation-1']);
    });
});

async function disconnectBob(room: ReconnectGapRoom): Promise<void> {
    await room.serviceAt(3_000).disconnectPresenceSession(SCOPE, groupId, 'session-bob', {
        generationId: 'bob-generation-2',
        actorPrincipalId: 'bob',
        requestId: 'disconnect-bob'
    });
}

function toPresentGenerations(snapshot: GroupSnapshot): readonly string[] {
    return snapshot.activeSessions.map((session) => session.generationId);
}
