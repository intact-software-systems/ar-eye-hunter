import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupStateTestService } from '../group-state-test-runtime.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { expect, it } from 'vitest';
import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import { createService, requireSnapshot, seedOpenGroup } from '../presence/group-presence-test-runtime.ts';
import { groupRef, SCOPE } from './group-mutation-test-runtime.ts';

interface TestCourt {
    readonly writer: GroupStateTestService;
    writerAt(offset: number): GroupStateTestService;
    readonly base: number;
    readonly owner: { actorPrincipalId: string; actorSessionId: string };
    readonly player: { actorPrincipalId: string; actorSessionId: string };
    checkpoint(): Promise<RoomCheckpoint | undefined>;
    metadata(): Promise<ApiJsonObject>;
}

async function createCourt(database = new GroupBarrierRepository()): Promise<TestCourt> {
    const base = Date.now();
    database.nowEpochMs = () => base;
    await seedOpenGroup(database, 'court');
    const writerAt = (offset: number) =>
        createService({
            runtimeRepository: database,
            nowEpochMs: base + offset,
            attemptCount: 4,
            injectedRandomId: () => crypto.randomUUID(),
            timing: undefined
        });
    const writer = writerAt(2000);
    const owner = { actorPrincipalId: 'alice', actorSessionId: 'alice-session' };
    const player = { actorPrincipalId: 'bob', actorSessionId: 'bob-session' };
    await writer.joinGroup(SCOPE, 'court', { actorPrincipalId: 'bob', requestId: 'join-bob' });
    for (const actor of [owner, player]) {
        await writer.connectPresenceSession(SCOPE, 'court', actor.actorSessionId, {
            ...actor,
            principalId: actor.actorPrincipalId,
            generationId: 'presence-' + actor.actorPrincipalId,
            connectionGenerationId: 'socket-' + actor.actorPrincipalId,
            publicationKey: null,
            requestId: 'connect-' + actor.actorPrincipalId
        });
    }
    const metadata = async () => (await requireSnapshot(database, 'court')).group.metadata;
    const checkpoint = async () =>
        (await createTestGroupStateRepository(database).findGroupCheckpointEntry(groupRef('court')))?.value.checkpoint;
    return { writer, writerAt, base, owner, player, metadata, checkpoint };
}

it('serializes appointments and opens the deputy window on director disconnect', async () => {
    const { writer, writerAt, base, owner, player, metadata } = await createCourt();
    await writer.appointDirector(SCOPE, 'court', {
        ...owner,
        requestId: 'configure',
        succession: {
            operation: 'configure',
            expectedDirectorEpoch: 0,
            expectedRevision: 0,
            reconnectWindowMs: 100,
            deputyWindowMs: 150,
            deputyPrincipalId: 'alice'
        }
    });
    expect(await metadata()).toHaveProperty('rallarDirectorSuccession.deputyPrincipalId', 'alice');
    const appoint = { operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'bob', targetSessionId: 'bob-session' } as const;
    const race = await Promise.allSettled(
        ['replace-one', 'replace-two'].map((requestId) => writerAt(2000).appointDirector(SCOPE, 'court', { ...owner, requestId, succession: appoint }))
    );
    expect(
        race.filter((result) => result.status === 'fulfilled'),
        race.map((result) => result.status === 'rejected' ? String(result.reason) : 'applied').join(', ')
    ).toHaveLength(1);
    expect(readRallarGroupDirectorAppointment(await metadata())).toMatchObject({ principalId: 'bob', sessionId: 'bob-session', epoch: 1 });
    await writer.disconnectPresenceSession(SCOPE, 'court', player.actorSessionId, {
        actorPrincipalId: 'bob',
        principalId: 'bob',
        generationId: 'presence-bob',
        reason: 'closed',
        requestId: 'director-disconnect'
    });
    expect(await metadata()).toHaveProperty('rallarDirectorSuccession.loss.reconnectUntilEpochMs', base + 2100);
    const claim = { operation: 'claim-deputy', expectedDirectorEpoch: 1 } as const;
    await expect(writerAt(2099).appointDirector(SCOPE, 'court', { ...owner, requestId: 'too-early', succession: claim })).rejects.toThrow();
    await writerAt(2100).appointDirector(SCOPE, 'court', { ...owner, requestId: 'deputy-claim', succession: claim });
    expect(readRallarGroupDirectorAppointment(await metadata())).toMatchObject({ principalId: 'alice', epoch: 2 });
    await expect(writerAt(2101).appointDirector(SCOPE, 'court', { ...player, requestId: 'unfenced' })).rejects.toThrow();
});

it('a new director can continue a saved room checkpoint after the first director leaves', async () => {
    const { writer, writerAt, owner, player, checkpoint } = await createCourt();
    const appoint = (epoch: number, actor: typeof owner) => writer.appointDirector(SCOPE, 'court', {
        ...owner, requestId: 'appoint-checkpoint-' + epoch, succession: {
            operation: 'appoint', expectedDirectorEpoch: epoch,
            targetPrincipalId: actor.actorPrincipalId, targetSessionId: actor.actorSessionId
        }
    });
    const save = (actor: typeof owner, epoch: number, revision: number, strokes: string[], requestId: string) =>
        writerAt(2010).updateGroup(SCOPE, 'court', {
            ...actor, requestId,
            roomCheckpoint: { expectedDirectorEpoch: epoch, expectedRevision: revision, value: { strokes } }
        });
    await appoint(0, owner);
    await save(owner, 1, 0, ['bridge'], 'save-bridge');
    expect(await checkpoint()).toEqual({ revision: 1, value: { strokes: ['bridge'] } });
    await appoint(1, player);
    await writer.disconnectPresenceSession(SCOPE, 'court', owner.actorSessionId, {
        ...owner, principalId: owner.actorPrincipalId, generationId: 'presence-alice', reason: 'closed', requestId: 'leave'
    });
    expect(await checkpoint()).toEqual({ revision: 1, value: { strokes: ['bridge'] } });
    await expect(save(owner, 1, 1, ['late'], 'late-save')).rejects.toMatchObject({ code: 'room-director-changed' });
    await expect(save(player, 2, 0, ['outdated'], 'stale-save')).rejects.toMatchObject({ status: 409 });
    await save(player, 2, 1, ['bridge', 'ball'], 'next-save');
    expect(await checkpoint()).toEqual({ revision: 2, value: { strokes: ['bridge', 'ball'] } });
});

it('commits only one of two simultaneous checkpoint saves based on the same revision', async () => {
    const database = new GroupBarrierRepository();
    const { writer, writerAt, owner, checkpoint } = await createCourt(database);
    await writer.appointDirector(SCOPE, 'court', {
        ...owner, requestId: 'appoint-writer', succession: {
            operation: 'appoint', expectedDirectorEpoch: 0,
            targetPrincipalId: owner.actorPrincipalId, targetSessionId: owner.actorSessionId
        }
    });

    database.armGroupReadBarrier(2);
    const proposals = ['bridge', 'lever'];
    const save = (drawing: string) => writerAt(2010).updateGroup(SCOPE, 'court', {
        ...owner, requestId: 'save-' + drawing,
        roomCheckpoint: { expectedDirectorEpoch: 1, expectedRevision: 0, value: { drawing } }
    });
    const results = await Promise.allSettled(proposals.map(save));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')?.reason)
        .toMatchObject({ code: 'runtime-state-write-conflict' });

    // A service call delivers one attempt. Re-deliver the losing request with the same identity.
    const loser = proposals[results.findIndex(result => result.status === 'rejected')];
    await expect(save(loser)).rejects.toMatchObject({ status: 409, code: 'room-checkpoint-revision-conflict' });
    const winner = proposals[results.findIndex(result => result.status === 'fulfilled')];
    expect(await checkpoint()).toEqual({ revision: 1, value: { drawing: winner } });
});

it('refuses a checkpoint from the director of a group that is not a room', async () => {
    const { writer, writerAt, owner } = await createCourt();
    await writer.appointDirector(SCOPE, 'court', {
        ...owner, requestId: 'appoint-room-director', succession: {
            operation: 'appoint', expectedDirectorEpoch: 0,
            targetPrincipalId: owner.actorPrincipalId, targetSessionId: owner.actorSessionId
        }
    });
    await writer.updateGroup(SCOPE, 'court', { ...owner, requestId: 'become-party', kind: 'party' });
    await expect(writerAt(2010).updateGroup(SCOPE, 'court', {
        ...owner, requestId: 'party-save',
        roomCheckpoint: { expectedDirectorEpoch: 1, expectedRevision: 0, value: { drawing: 'bridge' } }
    })).rejects.toMatchObject({ status: 400, code: 'group-mutation-rejected' });
});

it('admits a specifically appointed spectator and refuses a session from another account', async () => {
    const { writer, owner } = await createCourt();
    await writer.updateGroup(SCOPE, 'court', { ...owner, requestId: 'allow-spectators', maxSpectators: 1 });
    const spectator = { actorPrincipalId: 'sam', actorSessionId: 'sam-browser' };
    await writer.joinGroup(SCOPE, 'court', { ...spectator, participation: 'spectator', requestId: 'watch' });
    await writer.connectPresenceSession(SCOPE, 'court', spectator.actorSessionId, {
        ...spectator,
        principalId: 'sam',
        generationId: 'sam-generation',
        connectionGenerationId: 'sam-socket',
        publicationKey: null,
        requestId: 'arrive'
    });
    const appoint = { operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'sam', targetSessionId: 'sam-browser' } as const;
    await expect(writer.appointDirector(SCOPE, 'court', {
        ...owner,
        requestId: 'wrong-session',
        succession: {
            ...appoint,
            targetSessionId: 'bob-session'
        }
    })).rejects.toMatchObject({ code: 'group-mutation-rejected' });
    await writer.appointDirector(SCOPE, 'court', { ...owner, requestId: 'appoint-spectator', succession: appoint });
    await writer.updateGroup(SCOPE, 'court', {
        ...spectator,
        requestId: 'start-program',
        roomClock: {
            operation: 'publish-schedule',
            name: 'court-program',
            expectedDirectorEpoch: 1,
            expectedRevision: 0,
            phases: [{ phase: 'game', startsAtEpochMs: 2000 }]
        }
    });
});

it('settles a silent lease expiration from the stored expiry, without a disconnect or sweep', async () => {
    const { writer, writerAt, base, owner, player, metadata } = await createCourt();
    await writerAt(2010).connectPresenceSession(SCOPE, 'court', player.actorSessionId, {
        ...player,
        principalId: 'bob',
        generationId: 'short-lease',
        connectionGenerationId: 'socket-bob',
        publicationKey: null,
        expiresAtEpochMs: base + 2400,
        requestId: 'short-lease'
    });
    await writer.appointDirector(SCOPE, 'court', {
        ...owner,
        requestId: 'configure',
        succession: {
            operation: 'configure',
            expectedDirectorEpoch: 0,
            expectedRevision: 0,
            reconnectWindowMs: 100,
            deputyWindowMs: 150,
            deputyPrincipalId: 'alice'
        }
    });
    await writerAt(2020).appointDirector(SCOPE, 'court', {
        ...owner,
        requestId: 'appointment',
        succession: {
            operation: 'appoint',
            expectedDirectorEpoch: 0,
            targetPrincipalId: 'bob',
            targetSessionId: 'bob-session'
        }
    });
    const claim = { operation: 'claim-deputy', expectedDirectorEpoch: 1 } as const;
    await expect(writerAt(2499).appointDirector(SCOPE, 'court', { ...owner, succession: claim, requestId: 'early' })).rejects.toThrow();
    const replacement = { ...owner, requestId: 'claim', succession: claim };
    await writerAt(2500).appointDirector(SCOPE, 'court', replacement);
    await writerAt(2510).appointDirector(SCOPE, 'court', replacement);
    expect(readRallarGroupDirectorAppointment(await metadata())).toMatchObject({ principalId: 'alice', epoch: 2 });
});

it('preserves the epoch through metadata writes and revokes a departed director even after rejoining', async () => {
    const { writer, writerAt, owner, player, metadata } = await createCourt();
    await writer.appointDirector(SCOPE, 'court', {
        ...owner,
        requestId: 'appointment',
        succession: {
            operation: 'appoint',
            expectedDirectorEpoch: 0,
            targetPrincipalId: 'bob',
            targetSessionId: 'bob-session'
        }
    });
    await writer.updateGroup(SCOPE, 'court', { ...owner, requestId: 'merge', metadata: { venue: 'Court A' } });
    expect(readRallarGroupDirectorAppointment(await metadata())).toMatchObject({ epoch: 1 });
    await writer.banGroupMember(SCOPE, 'court', 'bob', { ...owner, requestId: 'ban' });
    await writer.unbanGroupMember(SCOPE, 'court', 'bob', { ...owner, requestId: 'readmit' });
    await writer.joinGroup(SCOPE, 'court', { ...player, requestId: 'rejoin' });
    await writerAt(2010).connectPresenceSession(SCOPE, 'court', player.actorSessionId, {
        ...player,
        principalId: 'bob',
        generationId: 'rejoin',
        connectionGenerationId: 'socket-bob',
        publicationKey: null,
        requestId: 'reconnect'
    });
    await expect(
        writerAt(2011).updateGroup(SCOPE, 'court', {
            ...player,
            requestId: 'stale-command',
            roomClock: {
                operation: 'publish-schedule',
                name: 'program',
                expectedRevision: 0,
                expectedDirectorEpoch: 1,
                phases: [{ phase: 'game', startsAtEpochMs: 100 }]
            }
        })
    ).rejects.toMatchObject({ code: 'room-director-changed' });
});
