import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { computeGroupStateDeltaEnvelope } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-effects.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { writeGuardedViewPublication } from '@shared-server/rallar-system/websocket/outbox/guarded-view-publication.ts';
import { changeRoomEvent, createRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';
import { expect, it } from 'vitest';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    RETENTION_REF,
    seedRetentionRoom
} from '../group-state/retention/group-retention-database-fixture.ts';

type RetentionDatabaseFixture = Awaited<ReturnType<typeof createRetentionDatabaseFixture>>;

const COURT_REF = { ...RETENTION_REF, groupId: 'court-a' };

it('tells pages that the organizer\'s publication grant is gone when the organizer leaves its seat', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const playing = await seatOrganizer(fixture);
        await grantOrganizerPublication(fixture);

        await writeEventCommand(fixture, playing, {
            action: 'release',
            groupId: COURT_REF.groupId,
            occurrence: playing.courts[0]!.occurrence,
            requeue: false
        });

        const event = (await fixture.repository.listEvents(COURT_REF)).at(-1)!;
        expect(event).toMatchObject({ eventType: 'group-updated', payload: { principalId: 'owner' } });
        // The presence summary and the predecessor only label the delta; its grants come from the event and the snapshot.
        const delta = computeGroupStateDeltaEnvelope({
            event,
            coalescedEvents: [event],
            summary: {
                outcome: 'no-op',
                evaluatedAtEpochMs: fixture.nowEpochMs,
                summary: (await fixture.repository.findPresenceSummaryEntry(COURT_REF))!.value
            },
            predecessorCausalRevision: event.causalRevision,
            snapshot: (await fixture.repository.readSnapshot(COURT_REF))!
        });
        expect(delta).toMatchObject({ publicationGrants: [], removedPublicationGrantPrincipalIds: ['owner'] });
    }
    finally {
        await fixture.storage.close();
    }
});

async function seatOrganizer(fixture: RetentionDatabaseFixture): Promise<RoomEvent> {
    const command = {
        action: 'create',
        courts: [{ groupId: COURT_REF.groupId, capacity: 1 }],
        emptyReturnWindowMs: 12_345,
        closesAt: fixture.nowEpochMs + 30_000
    } as const;
    const created = createRoomEvent({ command, lobby: RETENTION_REF, organizerId: 'owner', nowEpochMs: fixture.nowEpochMs });
    await commitEventChange(fixture, { before: null, after: created, command });
    const proposed = await writeEventCommand(fixture, created, { action: 'propose', partyId: 'owner-party', players: ['owner'] });
    const court = proposed.courts[0]!;
    return await writeEventCommand(fixture, proposed, {
        action: 'claim',
        groupId: COURT_REF.groupId,
        occurrence: court.occurrence,
        offerRevision: court.seats[0]!.offerRevision,
        partyId: 'owner-party'
    });
}

async function grantOrganizerPublication(fixture: RetentionDatabaseFixture): Promise<void> {
    const granted = await prepareMutation(
        fixture,
        mutationDescriptor({
            operation: 'grantGroupPublication',
            scope: COURT_REF,
            groupId: COURT_REF.groupId,
            targetPrincipalId: 'owner',
            request: { requestId: 'grant-organizer', topicId: 'room.feed', publish: true, subscribe: true, actorPrincipalId: 'owner' }
        })
    );
    await commitMutation(fixture, requireMutationWrite(granted.computed));
}

async function writeEventCommand(
    fixture: RetentionDatabaseFixture,
    before: RoomEvent,
    command: Parameters<typeof changeRoomEvent>[0]['command']
): Promise<RoomEvent> {
    const after = changeRoomEvent({ event: before, command, principalId: 'owner', nowEpochMs: fixture.nowEpochMs });
    await commitEventChange(fixture, { before, after, command });
    return after;
}

async function commitEventChange(
    fixture: RetentionDatabaseFixture,
    change: Pick<EventRoomAccessEffects.Input, 'before' | 'after' | 'command'>
): Promise<void> {
    const effects = new EventRoomAccessEffects({
        groups: fixture.repository,
        sessions: new AuthSessionPersistence(fixture.runtime),
        serviceId: 'events',
        finishedRetentionMs: 3_600_000
    });
    const writes = await effects.prepare({
        ...change,
        lobbyRef: RETENTION_REF,
        actor: { principalId: 'owner', sessionId: 'owner-session' },
        requestId: `test-${change.after.revision}`,
        nowEpochMs: fixture.nowEpochMs,
        traceId: 'trace'
    });
    const events = new RoomEventRepository(fixture.runtime);
    const publication = events.prepare(await events.read(RETENTION_REF), change.after, [], {
        createdAtEpochMs: fixture.nowEpochMs,
        retentionMs: 3_600_000,
        traceId: 'trace',
        serviceId: 'events',
        audience: ['owner']
    });
    await fixture.storage.sql.begin(async (transaction) => {
        await writeGuardedViewPublication(transaction, publication);
        await effects.write(transaction, writes);
    });
}
